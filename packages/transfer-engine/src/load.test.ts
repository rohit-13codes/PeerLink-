import { describe, expect, it } from 'vitest';
import { TransferEngine, type FileTransferTransport, type TransferSourceFile } from './TransferEngine.js';

function makeDeterministicPayload(bytesCount: number): Uint8Array {
  const buf = new Uint8Array(bytesCount);
  for (let i = 0; i < bytesCount; i += 1) {
    buf[i] = (i * 31 + 17) & 0xff;
  }
  return buf;
}

describe('Phase 13 — Transfer Engine Throughput & Backpressure Load Benchmark', () => {
  it('streams a 12 MiB payload in 64 KiB chunks under bufferedAmount backpressure with byte-for-byte SHA-256 verification', async () => {
    const PAYLOAD_BYTES = 12 * 1024 * 1024;
    const CHUNK_SIZE = 64 * 1024;
    const HIGH_WATER = 512 * 1024;
    const LOW_WATER = 128 * 1024;

    const payload = makeDeterministicPayload(PAYLOAD_BYTES);
    const blob = new Blob([payload as BlobPart], { type: 'application/octet-stream' });
    const source: TransferSourceFile = {
      name: 'phase13-12mb-benchmark.bin',
      type: 'application/octet-stream',
      size: PAYLOAD_BYTES,
      slice: (start, end) => blob.slice(start, end),
    };

    const peers: { sender?: TransferEngine; receiver?: TransferEngine } = {};
    let simulatedBuffered = 0;
    let peakBuffered = 0;
    const waiters: Array<() => void> = [];

    const senderTransport: FileTransferTransport = {
      sendControl: (rawJson) => {
        queueMicrotask(() => void peers.receiver?.handleControlMessage(rawJson));
        return true;
      },
      sendFileChunk: (buffer) => {
        simulatedBuffered += buffer.byteLength;
        peakBuffered = Math.max(peakBuffered, simulatedBuffered);
        queueMicrotask(() => {
          void peers.receiver?.handleBinaryChunk(buffer);
          simulatedBuffered = Math.max(0, simulatedBuffered - buffer.byteLength);
          if (simulatedBuffered <= LOW_WATER) {
            while (waiters.length > 0) {
              waiters.shift()!();
            }
          }
        });
        return true;
      },
      getBufferedAmount: () => simulatedBuffered,
      waitForLowBuffer: (_low, signal) =>
        new Promise<void>((resolve, reject) => {
          if (signal?.aborted) {
            reject(new Error('aborted'));
            return;
          }
          if (simulatedBuffered <= LOW_WATER) {
            resolve();
            return;
          }
          waiters.push(resolve);
        }),
      getMaxMessageSize: () => 256 * 1024,
    };

    const receiverTransport: FileTransferTransport = {
      sendControl: (rawJson) => {
        queueMicrotask(() => void peers.sender?.handleControlMessage(rawJson));
        return true;
      },
      sendFileChunk: () => false,
      getBufferedAmount: () => 0,
      waitForLowBuffer: async () => undefined,
      getMaxMessageSize: () => 256 * 1024,
    };

    let completedResolve: () => void = () => undefined;
    const completed = new Promise<void>((resolve) => {
      completedResolve = resolve;
    });

    let senderLatest = null as Awaited<ReturnType<TransferEngine['offerFile']>> | null;
    let receiverLatest = null as Awaited<ReturnType<TransferEngine['offerFile']>> | null;

    peers.sender = new TransferEngine({
      localPeerId: 'PL-AAAA-2222',
      remotePeerId: 'PL-BBBB-3333',
      sessionId: '550e8400-e29b-41d4-a716-446655440099',
      transport: senderTransport,
      chunkSizeBytes: CHUNK_SIZE,
      highWaterMarkBytes: HIGH_WATER,
      lowWaterMarkBytes: LOW_WATER,
      onTransferChange: (rec) => {
        senderLatest = rec;
        if (rec.state === 'COMPLETED' && receiverLatest?.state === 'COMPLETED') {
          completedResolve();
        }
      },
    });

    peers.receiver = new TransferEngine({
      localPeerId: 'PL-BBBB-3333',
      remotePeerId: 'PL-AAAA-2222',
      sessionId: '550e8400-e29b-41d4-a716-446655440099',
      transport: receiverTransport,
      chunkSizeBytes: CHUNK_SIZE,
      highWaterMarkBytes: HIGH_WATER,
      lowWaterMarkBytes: LOW_WATER,
      onTransferChange: (rec) => {
        receiverLatest = rec;
        if (rec.state === 'OFFERED' && rec.direction === 'incoming') {
          peers.receiver?.acceptOffer(rec.transferId);
        }
        if (rec.state === 'COMPLETED' && senderLatest?.state === 'COMPLETED') {
          completedResolve();
        }
      },
    });

    const startMs = performance.now();
    await peers.sender.offerFile(source);
    await completed;
    const elapsedMs = performance.now() - startMs;

    expect(senderLatest?.state).toBe('COMPLETED');
    expect(receiverLatest?.state).toBe('COMPLETED');
    expect(receiverLatest?.verifiedSha256).toBe(senderLatest?.expectedSha256);
    expect(receiverLatest?.resultBlob?.size).toBe(PAYLOAD_BYTES);
    expect(peakBuffered).toBeLessThanOrEqual(HIGH_WATER + CHUNK_SIZE * 2);
    expect(elapsedMs).toBeLessThan(10_000);
  });
});
