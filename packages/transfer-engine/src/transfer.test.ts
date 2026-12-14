import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAX_FILE_SIZE_BYTES,
  TransferEngine,
  type FileTransferTransport,
  type TransferSourceFile,
} from './TransferEngine.js';
import { decodeChunkFrame, encodeChunkFrame, sanitizeFileName } from './framing.js';

const ALICE_PEER = 'PL-7K92-AB3C';
const BOB_PEER = 'PL-8M34-CD56';
const SESSION_ID = '550e8400-e29b-41d4-a716-446655440000';

function makeSourceFile(name: string, bytes: Uint8Array, type = 'application/octet-stream'): TransferSourceFile {
  const blob = new Blob([bytes as BlobPart], { type });
  return {
    name,
    type,
    size: bytes.byteLength,
    slice: (start: number, end: number) => blob.slice(start, end),
  };
}

function createLinkedEngines(opts: {
  chunkSizeBytes?: number;
  highWaterMarkBytes?: number;
  lowWaterMarkBytes?: number;
  tamperChunkIndex?: number;
} = {}) {
  const peers: { alice?: TransferEngine; bob?: TransferEngine } = {};
  let aliceBuffered = 0;
  let drainResolvers: Array<() => void> = [];
  let sentChunks = 0;

  const aliceTransport: FileTransferTransport = {
    sendControl: (rawJson) => {
      queueMicrotask(() => void peers.bob?.handleControlMessage(rawJson));
      return true;
    },
    sendFileChunk: (buffer) => {
      const idx = sentChunks;
      sentChunks += 1;
      let wireBuffer = buffer;
      if (opts.tamperChunkIndex === idx) {
        const copy = new Uint8Array(buffer.slice(0));
        copy[copy.byteLength - 1] = (copy[copy.byteLength - 1]! ^ 0xff);
        wireBuffer = copy.buffer;
      }
      aliceBuffered += wireBuffer.byteLength;
      queueMicrotask(() => void peers.bob?.handleBinaryChunk(wireBuffer));
      return true;
    },
    getBufferedAmount: () => aliceBuffered,
    waitForLowBuffer: (_low, signal) =>
      new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
          reject(new Error('aborted'));
          return;
        }
        const onAbort = () => reject(new Error('aborted'));
        signal?.addEventListener('abort', onAbort, { once: true });
        drainResolvers.push(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        });
      }),
    getMaxMessageSize: () => 262_144,
  };

  const bobTransport: FileTransferTransport = {
    sendControl: (rawJson) => {
      queueMicrotask(() => void peers.alice?.handleControlMessage(rawJson));
      return true;
    },
    sendFileChunk: () => true,
    getBufferedAmount: () => 0,
    waitForLowBuffer: async () => undefined,
    getMaxMessageSize: () => 262_144,
  };

  const alice = new TransferEngine({
    localPeerId: ALICE_PEER,
    remotePeerId: BOB_PEER,
    sessionId: SESSION_ID,
    transport: aliceTransport,
    chunkSizeBytes: opts.chunkSizeBytes ?? 16 * 1024,
    highWaterMarkBytes: opts.highWaterMarkBytes ?? 1024 * 1024,
    lowWaterMarkBytes: opts.lowWaterMarkBytes ?? 256 * 1024,
  });

  const bob = new TransferEngine({
    localPeerId: BOB_PEER,
    remotePeerId: ALICE_PEER,
    sessionId: SESSION_ID,
    transport: bobTransport,
    chunkSizeBytes: opts.chunkSizeBytes ?? 16 * 1024,
  });

  peers.alice = alice;
  peers.bob = bob;

  const drainAliceBuffer = () => {
    aliceBuffered = 0;
    const list = drainResolvers;
    drainResolvers = [];
    for (const r of list) r();
  };

  return { alice, bob, drainAliceBuffer, getSentChunks: () => sentChunks };
}

async function flushMicrotasks(rounds = 30): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, 2));
  }
}

describe('@peerlink/transfer-engine (Phase 6)', () => {
  it('encodes/decodes 30-byte binary frames and sanitizes untrusted filenames', () => {
    const payload = new Uint8Array([10, 20, 30, 40]);
    const buf = encodeChunkFrame({
      protocolVersion: 1,
      transferId: '550e8400-e29b-41d4-a716-446655440099',
      chunkIndex: 0,
      totalChunks: 2,
      payloadLength: payload.byteLength,
      finalChunk: false,
      payload,
    });
    const decoded = decodeChunkFrame(buf);
    expect(decoded.transferId).toBe('550e8400-e29b-41d4-a716-446655440099');
    expect(decoded.payload).toEqual(payload);
    expect(decoded.finalChunk).toBe(false);

    expect(() => decodeChunkFrame(new ArrayBuffer(10))).toThrow();
    expect(sanitizeFileName('../../evil<script>?.exe\u0000')).toBe('evil_script__.exe_');
    expect(sanitizeFileName('...')).toBe('received-file.bin');
  });

  it('transfers multi-chunk file with backpressure pause/resume and verifies SHA-256 byte-for-byte', async () => {
    const { alice, bob, drainAliceBuffer } = createLinkedEngines({
      chunkSizeBytes: 16 * 1024,
      highWaterMarkBytes: 20 * 1024,
      lowWaterMarkBytes: 8 * 1024,
    });

    const data = new Uint8Array(50 * 1024);
    for (let i = 0; i < data.length; i += 1) data[i] = i % 251;

    const offer = await alice.offerFile(makeSourceFile('sample.bin', data));
    await flushMicrotasks(10);

    const bobIncoming = bob.getTransfer(offer.transferId);
    expect(bobIncoming?.state).toBe('OFFERED');

    bob.acceptOffer(offer.transferId);
    await flushMicrotasks(10);

    // Backpressure pauses after highWaterMark; draining resumes transfer
    expect(alice.getTransfer(offer.transferId)?.chunksTransferred).toBeLessThan(4);
    drainAliceBuffer();
    await flushMicrotasks(20);

    const aliceDone = alice.getTransfer(offer.transferId);
    const bobDone = bob.getTransfer(offer.transferId);
    expect(aliceDone?.state).toBe('COMPLETED');
    expect(bobDone?.state).toBe('COMPLETED');
    expect(bobDone?.progressPercent).toBe(100);
    expect(bobDone?.verifiedSha256).toBe(offer.expectedSha256);

    const receivedBytes = new Uint8Array(await bobDone!.resultBlob!.arrayBuffer());
    expect(receivedBytes).toEqual(data);
  });

  it('rejects offer without sending chunks and handles mid-transfer cancellation cleanly', async () => {
    const { alice, bob, getSentChunks } = createLinkedEngines();
    const data = new Uint8Array(24 * 1024);

    const offer1 = await alice.offerFile(makeSourceFile('declined.txt', data));
    await flushMicrotasks(10);
    bob.rejectOffer(offer1.transferId);
    await flushMicrotasks(10);

    expect(alice.getTransfer(offer1.transferId)?.state).toBe('REJECTED');
    expect(bob.getTransfer(offer1.transferId)?.state).toBe('REJECTED');
    expect(getSentChunks()).toBe(0);

    const { alice: a2, bob: b2 } = createLinkedEngines({
      chunkSizeBytes: 16 * 1024,
      highWaterMarkBytes: 1024, // pause after first chunk
    });
    const offer2 = await a2.offerFile(makeSourceFile('cancel.bin', new Uint8Array(40 * 1024)));
    await flushMicrotasks(10);
    b2.acceptOffer(offer2.transferId);
    await flushMicrotasks(10);
    a2.cancelTransfer(offer2.transferId, 'User stopped');
    await flushMicrotasks(10);

    expect(a2.getTransfer(offer2.transferId)?.state).toBe('CANCELLED');
    expect(b2.getTransfer(offer2.transferId)?.state).toBe('CANCELLED');
    expect(b2.getTransfer(offer2.transferId)?.resultBlob).toBeUndefined();
  });

  it('fails integrity verification when a received chunk byte is tampered and enforces size & disconnect rules', async () => {
    const { alice, bob } = createLinkedEngines({ tamperChunkIndex: 0 });
    const data = new Uint8Array(20 * 1024);
    data.fill(42);

    const offer = await alice.offerFile(makeSourceFile('tamper.bin', data));
    await flushMicrotasks(10);
    bob.acceptOffer(offer.transferId);
    await flushMicrotasks(25);

    const bobResult = bob.getTransfer(offer.transferId);
    const aliceResult = alice.getTransfer(offer.transferId);
    expect(bobResult?.state).toBe('FAILED');
    expect(bobResult?.errorReason).toMatch(/SHA-256 mismatch/i);
    expect(bobResult?.resultBlob).toBeUndefined();
    expect(aliceResult?.state).toBe('FAILED');

    // Enforces 100 MiB MVP limit
    await expect(
      alice.offerFile({
        name: 'huge.bin',
        type: 'application/octet-stream',
        size: DEFAULT_MAX_FILE_SIZE_BYTES + 1,
        slice: () => new Blob([]),
      }),
    ).rejects.toThrow(/exceeds configured limit/i);

    // Disconnect interrupts active transfers safely without false completion
    const { alice: a3, bob: b3 } = createLinkedEngines({ highWaterMarkBytes: 1024 });
    const offer3 = await a3.offerFile(makeSourceFile('drop.bin', new Uint8Array(40 * 1024)));
    await flushMicrotasks(10);
    b3.acceptOffer(offer3.transferId);
    await flushMicrotasks(10);
    a3.handleTransportInterrupted();
    b3.handleTransportInterrupted();
    expect(a3.getTransfer(offer3.transferId)?.state).toBe('FAILED');
    expect(b3.getTransfer(offer3.transferId)?.state).toBe('FAILED');
  });

  it('completes SHA-256 verification when file.complete on control channel arrives before final binary chunk', async () => {
    const delayedFileChunks: ArrayBuffer[] = [];
    const engines: { sender?: TransferEngine; receiver?: TransferEngine } = {};

    engines.sender = new TransferEngine({
      localPeerId: ALICE_PEER,
      remotePeerId: BOB_PEER,
      sessionId: SESSION_ID,
      chunkSizeBytes: 16 * 1024,
      transport: {
        sendControl: (raw) => {
          queueMicrotask(() => void engines.receiver?.handleControlMessage(raw));
          return true;
        },
        sendFileChunk: (buf) => {
          delayedFileChunks.push(buf);
          return true;
        },
        getBufferedAmount: () => 0,
        waitForLowBuffer: async () => undefined,
        getMaxMessageSize: () => 256 * 1024,
      },
    });

    engines.receiver = new TransferEngine({
      localPeerId: BOB_PEER,
      remotePeerId: ALICE_PEER,
      sessionId: SESSION_ID,
      chunkSizeBytes: 16 * 1024,
      transport: {
        sendControl: (raw) => {
          queueMicrotask(() => void engines.sender?.handleControlMessage(raw));
          return true;
        },
        sendFileChunk: () => false,
        getBufferedAmount: () => 0,
        waitForLowBuffer: async () => undefined,
        getMaxMessageSize: () => 256 * 1024,
      },
    });

    const payload = new Uint8Array(40 * 1024);
    payload.fill(77);
    const offer = await engines.sender.offerFile(makeSourceFile('race.bin', payload));
    await flushMicrotasks(10);
    engines.receiver.acceptOffer(offer.transferId);
    // Let sender loop queue all chunks and deliver file.complete BEFORE file chunks arrive
    await flushMicrotasks(25);
    expect(delayedFileChunks.length).toBe(3);
    expect(engines.receiver.getTransfer(offer.transferId)?.state).toBe('TRANSFERRING');

    // Now deliver trailing file chunks after file.complete
    for (const chunk of delayedFileChunks) {
      await engines.receiver.handleBinaryChunk(chunk);
    }
    await flushMicrotasks(20);

    expect(engines.receiver.getTransfer(offer.transferId)?.state).toBe('COMPLETED');
    expect(engines.sender.getTransfer(offer.transferId)?.state).toBe('COMPLETED');
  });
});
