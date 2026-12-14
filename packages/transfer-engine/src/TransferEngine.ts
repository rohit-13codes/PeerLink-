import {
  PROTOCOL_VERSION,
  parseDataChannelEnvelope,
  type DataChannelEnvelope,
} from '@peerlink/messaging-protocol';
import {
  FILE_FRAME_HEADER_BYTES,
  FILE_FRAME_PROTOCOL_VERSION,
  decodeChunkFrame,
  encodeChunkFrame,
  sanitizeFileName,
} from './framing.js';

export const DEFAULT_MAX_FILE_SIZE_BYTES = 100 * 1024 * 1024; // 100 MiB MVP cap
export const DEFAULT_CHUNK_SIZE_BYTES = 32 * 1024; // 32 KiB
export const MIN_CHUNK_SIZE_BYTES = 16 * 1024;
export const MAX_CHUNK_SIZE_BYTES = 64 * 1024;
export const DEFAULT_HIGH_WATER_MARK_BYTES = 1024 * 1024; // 1 MiB
export const DEFAULT_LOW_WATER_MARK_BYTES = 256 * 1024; // 256 KiB

export type TransferState =
  | 'IDLE'
  | 'OFFERED'
  | 'ACCEPTED'
  | 'TRANSFERRING'
  | 'VERIFYING'
  | 'COMPLETED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'FAILED';

const ALLOWED_TRANSITIONS: Record<TransferState, ReadonlySet<TransferState>> = {
  IDLE: new Set(['OFFERED']),
  OFFERED: new Set(['ACCEPTED', 'REJECTED', 'CANCELLED', 'FAILED']),
  ACCEPTED: new Set(['TRANSFERRING', 'CANCELLED', 'FAILED']),
  TRANSFERRING: new Set(['VERIFYING', 'CANCELLED', 'FAILED']),
  VERIFYING: new Set(['COMPLETED', 'CANCELLED', 'FAILED']),
  COMPLETED: new Set(),
  REJECTED: new Set(),
  CANCELLED: new Set(),
  FAILED: new Set(),
};

export interface TransferSourceFile {
  name: string;
  type: string;
  size: number;
  slice: (start: number, end: number) => Blob;
}

export interface TransferRecord {
  transferId: string;
  direction: 'outgoing' | 'incoming';
  peerId: string;
  fileName: string;
  mimeHint: string;
  fileSizeBytes: number;
  chunkSizeBytes: number;
  totalChunks: number;
  chunksTransferred: number;
  bytesTransferred: number;
  progressPercent: number;
  throughputBps: number;
  expectedSha256: string;
  verifiedSha256: string | null;
  state: TransferState;
  errorReason: string | null;
  startedAt: string;
  completedAt: string | null;
  resultBlob?: Blob;
}

export interface FileTransferTransport {
  sendControl: (rawJson: string) => boolean;
  sendFileChunk: (buffer: ArrayBuffer) => boolean;
  getBufferedAmount: () => number;
  waitForLowBuffer: (lowWaterMarkBytes: number, signal?: AbortSignal) => Promise<void>;
  getMaxMessageSize: () => number | null;
}

export interface TransferEngineOptions {
  localPeerId: string;
  remotePeerId: string;
  sessionId: string;
  transport: FileTransferTransport;
  maxFileSizeBytes?: number;
  chunkSizeBytes?: number;
  highWaterMarkBytes?: number;
  lowWaterMarkBytes?: number;
  onTransferChange?: (record: TransferRecord) => void;
}

interface OutgoingInternal {
  record: TransferRecord;
  file: TransferSourceFile;
  abortController: AbortController;
}

interface IncomingInternal {
  record: TransferRecord;
  chunks: Array<Uint8Array | undefined>;
  receivedCount: number;
  receivedBytes: number;
  startedMs: number | null;
  pendingCompleteSha256: string | null;
}

function generateUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function computeBlobSha256Hex(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const digest = await globalThis.crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export class TransferEngine {
  private readonly outgoing = new Map<string, OutgoingInternal>();
  private readonly incoming = new Map<string, IncomingInternal>();
  private readonly maxFileSizeBytes: number;
  private readonly configuredChunkSizeBytes: number;
  private readonly highWaterMarkBytes: number;
  private readonly lowWaterMarkBytes: number;

  constructor(private readonly options: TransferEngineOptions) {
    this.maxFileSizeBytes = options.maxFileSizeBytes ?? DEFAULT_MAX_FILE_SIZE_BYTES;
    const requestedChunk = options.chunkSizeBytes ?? DEFAULT_CHUNK_SIZE_BYTES;
    this.configuredChunkSizeBytes = Math.min(
      MAX_CHUNK_SIZE_BYTES,
      Math.max(MIN_CHUNK_SIZE_BYTES, requestedChunk),
    );
    this.highWaterMarkBytes = options.highWaterMarkBytes ?? DEFAULT_HIGH_WATER_MARK_BYTES;
    this.lowWaterMarkBytes = options.lowWaterMarkBytes ?? DEFAULT_LOW_WATER_MARK_BYTES;
  }

  getTransfers(): TransferRecord[] {
    const list: TransferRecord[] = [];
    for (const item of this.outgoing.values()) list.push({ ...item.record });
    for (const item of this.incoming.values()) list.push({ ...item.record });
    return list.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  getTransfer(transferId: string): TransferRecord | null {
    const out = this.outgoing.get(transferId);
    if (out) return { ...out.record };
    const inc = this.incoming.get(transferId);
    if (inc) return { ...inc.record };
    return null;
  }

  private transitionState(record: TransferRecord, next: TransferState, errorReason: string | null = null): void {
    const allowed = ALLOWED_TRANSITIONS[record.state];
    if (!allowed.has(next)) {
      throw new Error(`Invalid transfer state transition: ${record.state} -> ${next}`);
    }
    record.state = next;
    record.errorReason = errorReason;
    if (next === 'COMPLETED' || next === 'REJECTED' || next === 'CANCELLED' || next === 'FAILED') {
      record.completedAt = new Date().toISOString();
    }
    this.options.onTransferChange?.({ ...record });
  }

  private resolveEffectiveChunkSize(): number {
    const sctpMax = this.options.transport.getMaxMessageSize();
    if (sctpMax && sctpMax > FILE_FRAME_HEADER_BYTES + 1024) {
      return Math.min(this.configuredChunkSizeBytes, sctpMax - FILE_FRAME_HEADER_BYTES);
    }
    return this.configuredChunkSizeBytes;
  }

  private sendControlEnvelope<T extends DataChannelEnvelope['type']>(
    type: T,
    payload: Extract<DataChannelEnvelope, { type: T }>['payload'],
  ): boolean {
    const envelope = {
      version: PROTOCOL_VERSION,
      type,
      messageId: generateUuid(),
      sessionId: this.options.sessionId,
      senderPeerId: this.options.localPeerId,
      sentAt: new Date().toISOString(),
      payload,
    };
    return this.options.transport.sendControl(JSON.stringify(envelope));
  }

  async offerFile(file: TransferSourceFile): Promise<TransferRecord> {
    if (file.size <= 0) {
      throw new Error('Cannot transfer an empty file');
    }
    if (file.size > this.maxFileSizeBytes) {
      throw new Error(
        `File exceeds configured limit (${Math.round(this.maxFileSizeBytes / (1024 * 1024))} MiB)`,
      );
    }

    const chunkSizeBytes = this.resolveEffectiveChunkSize();
    const totalChunks = Math.ceil(file.size / chunkSizeBytes);
    const fullBlob = file.slice(0, file.size);
    const sha256 = await computeBlobSha256Hex(fullBlob);
    const transferId = generateUuid();
    const safeName = sanitizeFileName(file.name);

    const record: TransferRecord = {
      transferId,
      direction: 'outgoing',
      peerId: this.options.remotePeerId,
      fileName: safeName,
      mimeHint: file.type || 'application/octet-stream',
      fileSizeBytes: file.size,
      chunkSizeBytes,
      totalChunks,
      chunksTransferred: 0,
      bytesTransferred: 0,
      progressPercent: 0,
      throughputBps: 0,
      expectedSha256: sha256,
      verifiedSha256: null,
      state: 'IDLE',
      errorReason: null,
      startedAt: new Date().toISOString(),
      completedAt: null,
    };

    const internal: OutgoingInternal = {
      record,
      file,
      abortController: new AbortController(),
    };
    this.outgoing.set(transferId, internal);
    this.transitionState(record, 'OFFERED');

    const sent = this.sendControlEnvelope('file.offer', {
      transferId,
      fileName: safeName,
      mimeHint: record.mimeHint,
      fileSizeBytes: record.fileSizeBytes,
      chunkSizeBytes,
      totalChunks,
      sha256,
    });

    if (!sent) {
      this.transitionState(record, 'FAILED', 'Control channel is not open');
      throw new Error('Control channel is not open');
    }

    return { ...record };
  }

  acceptOffer(transferId: string): TransferRecord {
    const inc = this.incoming.get(transferId);
    if (!inc) throw new Error('Incoming transfer not found');
    if (inc.record.state !== 'OFFERED') {
      throw new Error(`Cannot accept transfer in state ${inc.record.state}`);
    }

    this.transitionState(inc.record, 'ACCEPTED');
    const sent = this.sendControlEnvelope('file.accept', { transferId });
    if (!sent) {
      this.transitionState(inc.record, 'FAILED', 'Control channel unavailable');
    }
    return { ...inc.record };
  }

  rejectOffer(transferId: string, reason = 'Declined by receiver'): TransferRecord {
    const inc = this.incoming.get(transferId);
    if (!inc) throw new Error('Incoming transfer not found');
    if (inc.record.state !== 'OFFERED') {
      throw new Error(`Cannot reject transfer in state ${inc.record.state}`);
    }

    inc.chunks = [];
    this.transitionState(inc.record, 'REJECTED', reason);
    this.sendControlEnvelope('file.reject', { transferId, reason });
    return { ...inc.record };
  }

  cancelTransfer(transferId: string, reason = 'Cancelled by user'): void {
    const out = this.outgoing.get(transferId);
    if (out) {
      if (
        out.record.state === 'COMPLETED' ||
        out.record.state === 'REJECTED' ||
        out.record.state === 'CANCELLED' ||
        out.record.state === 'FAILED'
      ) {
        return;
      }
      out.abortController.abort();
      this.transitionState(out.record, 'CANCELLED', reason);
      this.sendControlEnvelope('file.cancel', { transferId, reason });
      return;
    }

    const inc = this.incoming.get(transferId);
    if (inc) {
      if (
        inc.record.state === 'COMPLETED' ||
        inc.record.state === 'REJECTED' ||
        inc.record.state === 'CANCELLED' ||
        inc.record.state === 'FAILED'
      ) {
        return;
      }
      inc.chunks = [];
      this.transitionState(inc.record, 'CANCELLED', reason);
      this.sendControlEnvelope('file.cancel', { transferId, reason });
    }
  }

  handleTransportInterrupted(reason = 'Connection lost during transfer'): void {
    for (const out of this.outgoing.values()) {
      if (
        out.record.state === 'OFFERED' ||
        out.record.state === 'ACCEPTED' ||
        out.record.state === 'TRANSFERRING' ||
        out.record.state === 'VERIFYING'
      ) {
        out.abortController.abort();
        this.transitionState(out.record, 'FAILED', reason);
      }
    }
    for (const inc of this.incoming.values()) {
      if (
        inc.record.state === 'OFFERED' ||
        inc.record.state === 'ACCEPTED' ||
        inc.record.state === 'TRANSFERRING' ||
        inc.record.state === 'VERIFYING'
      ) {
        inc.chunks = [];
        this.transitionState(inc.record, 'FAILED', reason);
      }
    }
  }

  async handleControlMessage(rawJson: string): Promise<void> {
    const parsed = parseDataChannelEnvelope(rawJson, {
      senderPeerId: this.options.remotePeerId,
      sessionId: this.options.sessionId,
    });
    if (!parsed.ok) {
      return;
    }

    const env = parsed.envelope;

    if (env.type === 'file.offer') {
      const p = env.payload;
      if (p.fileSizeBytes > this.maxFileSizeBytes) {
        this.sendControlEnvelope('file.reject', {
          transferId: p.transferId,
          reason: 'File exceeds receiver size limit',
        });
        return;
      }
      const expectedChunks = Math.ceil(p.fileSizeBytes / p.chunkSizeBytes);
      if (p.totalChunks !== expectedChunks) {
        return;
      }

      const record: TransferRecord = {
        transferId: p.transferId,
        direction: 'incoming',
        peerId: this.options.remotePeerId,
        fileName: sanitizeFileName(p.fileName),
        mimeHint: p.mimeHint || 'application/octet-stream',
        fileSizeBytes: p.fileSizeBytes,
        chunkSizeBytes: p.chunkSizeBytes,
        totalChunks: p.totalChunks,
        chunksTransferred: 0,
        bytesTransferred: 0,
        progressPercent: 0,
        throughputBps: 0,
        expectedSha256: p.sha256,
        verifiedSha256: null,
        state: 'IDLE',
        errorReason: null,
        startedAt: new Date().toISOString(),
        completedAt: null,
      };
      this.incoming.set(p.transferId, {
        record,
        chunks: new Array<Uint8Array | undefined>(p.totalChunks),
        receivedCount: 0,
        receivedBytes: 0,
        startedMs: null,
        pendingCompleteSha256: null,
      });
      this.transitionState(record, 'OFFERED');
      return;
    }

    if (env.type === 'file.accept') {
      const out = this.outgoing.get(env.payload.transferId);
      if (!out || out.record.state !== 'OFFERED') return;
      this.transitionState(out.record, 'ACCEPTED');
      void this.runSenderLoop(out);
      return;
    }

    if (env.type === 'file.reject') {
      const out = this.outgoing.get(env.payload.transferId);
      if (!out || out.record.state !== 'OFFERED') return;
      this.transitionState(out.record, 'REJECTED', env.payload.reason ?? 'Rejected by receiver');
      return;
    }

    if (env.type === 'file.start') {
      const inc = this.incoming.get(env.payload.transferId);
      if (!inc || inc.record.state !== 'ACCEPTED') return;
      inc.startedMs = performance.now();
      this.transitionState(inc.record, 'TRANSFERRING');
      return;
    }

    if (env.type === 'transfer.progress') {
      const out = this.outgoing.get(env.payload.transferId);
      if (!out || out.record.state !== 'TRANSFERRING') return;
      this.options.onTransferChange?.({ ...out.record });
      return;
    }

    if (env.type === 'file.cancel') {
      const reason = env.payload.reason ?? 'Cancelled by remote peer';
      const out = this.outgoing.get(env.payload.transferId);
      if (out && out.record.state !== 'CANCELLED' && out.record.state !== 'COMPLETED') {
        out.abortController.abort();
        if (ALLOWED_TRANSITIONS[out.record.state].has('CANCELLED')) {
          this.transitionState(out.record, 'CANCELLED', reason);
        }
      }
      const inc = this.incoming.get(env.payload.transferId);
      if (inc && inc.record.state !== 'CANCELLED' && inc.record.state !== 'COMPLETED') {
        inc.chunks = [];
        if (ALLOWED_TRANSITIONS[inc.record.state].has('CANCELLED')) {
          this.transitionState(inc.record, 'CANCELLED', reason);
        }
      }
      return;
    }

    if (env.type === 'file.complete') {
      const out = this.outgoing.get(env.payload.transferId);
      if (out && env.payload.verified !== undefined) {
        if (out.record.state === 'VERIFYING') {
          if (env.payload.verified && env.payload.sha256 === out.record.expectedSha256) {
            out.record.verifiedSha256 = env.payload.sha256;
            out.record.progressPercent = 100;
            this.transitionState(out.record, 'COMPLETED');
          } else {
            this.transitionState(out.record, 'FAILED', 'Receiver reported integrity check failure');
          }
        }
        return;
      }

      const inc = this.incoming.get(env.payload.transferId);
      if (!inc) return;
      if (inc.record.state === 'ACCEPTED' || inc.record.state === 'TRANSFERRING') {
        inc.pendingCompleteSha256 = env.payload.sha256;
        if (
          inc.record.state === 'TRANSFERRING' &&
          inc.receivedCount === inc.record.totalChunks &&
          inc.receivedBytes === inc.record.fileSizeBytes
        ) {
          const sha = inc.pendingCompleteSha256;
          inc.pendingCompleteSha256 = null;
          await this.verifyAndFinalizeIncoming(inc, sha);
        }
      }
    }
  }

  async handleBinaryChunk(buffer: ArrayBuffer): Promise<void> {
    let frame;
    try {
      frame = decodeChunkFrame(buffer);
    } catch {
      return;
    }

    const inc = this.incoming.get(frame.transferId);
    if (!inc) return;
    if (inc.record.state === 'ACCEPTED') {
      inc.startedMs = performance.now();
      this.transitionState(inc.record, 'TRANSFERRING');
    }
    if (inc.record.state !== 'TRANSFERRING') {
      return;
    }
    if (frame.totalChunks !== inc.record.totalChunks) {
      inc.chunks = [];
      this.transitionState(inc.record, 'FAILED', 'Chunk count mismatch');
      return;
    }
    if (inc.chunks[frame.chunkIndex] !== undefined) {
      return;
    }

    if (inc.receivedBytes + frame.payloadLength > inc.record.fileSizeBytes) {
      inc.chunks = [];
      this.transitionState(inc.record, 'FAILED', 'Received bytes exceed offered file size');
      return;
    }

    inc.chunks[frame.chunkIndex] = frame.payload;
    inc.receivedCount += 1;
    inc.receivedBytes += frame.payloadLength;

    const elapsedSec = Math.max(
      0.001,
      ((performance.now() - (inc.startedMs ?? performance.now())) / 1000),
    );
    inc.record.chunksTransferred = inc.receivedCount;
    inc.record.bytesTransferred = inc.receivedBytes;
    // Cap progress at 99% until SHA-256 verification succeeds (Section 7.5)
    inc.record.progressPercent = Math.min(
      99,
      Math.floor((inc.receivedBytes / inc.record.fileSizeBytes) * 100),
    );
    inc.record.throughputBps = Math.round((inc.receivedBytes * 8) / elapsedSec);
    this.options.onTransferChange?.({ ...inc.record });

    if (inc.receivedCount % 10 === 0 || frame.finalChunk) {
      this.sendControlEnvelope('transfer.progress', {
        transferId: inc.record.transferId,
        chunksReceived: inc.receivedCount,
        bytesReceived: inc.receivedBytes,
      });
    }

    if (
      inc.pendingCompleteSha256 !== null &&
      inc.receivedCount === inc.record.totalChunks &&
      inc.receivedBytes === inc.record.fileSizeBytes
    ) {
      const sha = inc.pendingCompleteSha256;
      inc.pendingCompleteSha256 = null;
      await this.verifyAndFinalizeIncoming(inc, sha);
    }
  }

  private async verifyAndFinalizeIncoming(
    inc: IncomingInternal,
    completeSha256: string,
  ): Promise<void> {
    this.transitionState(inc.record, 'VERIFYING');

    if (
      inc.receivedCount !== inc.record.totalChunks ||
      inc.receivedBytes !== inc.record.fileSizeBytes ||
      inc.chunks.some((c) => c === undefined)
    ) {
      inc.chunks = [];
      this.transitionState(inc.record, 'FAILED', 'Incomplete file chunks received');
      this.sendControlEnvelope('file.complete', {
        transferId: inc.record.transferId,
        sha256: inc.record.expectedSha256,
        verified: false,
      });
      return;
    }

    const blobParts = inc.chunks as Uint8Array[];
    const reassembled = new Blob(blobParts as BlobPart[], { type: inc.record.mimeHint });
    inc.chunks = [];

    const computedSha256 = await computeBlobSha256Hex(reassembled);
    inc.record.verifiedSha256 = computedSha256;

    if (computedSha256 !== inc.record.expectedSha256 || computedSha256 !== completeSha256) {
      this.transitionState(
        inc.record,
        'FAILED',
        'Integrity Check Failed: SHA-256 mismatch — file discarded',
      );
      this.sendControlEnvelope('file.complete', {
        transferId: inc.record.transferId,
        sha256: computedSha256,
        verified: false,
      });
      return;
    }

    inc.record.resultBlob = reassembled;
    inc.record.progressPercent = 100;
    this.transitionState(inc.record, 'COMPLETED');
    this.sendControlEnvelope('file.complete', {
      transferId: inc.record.transferId,
      sha256: computedSha256,
      verified: true,
    });
  }

  private async runSenderLoop(out: OutgoingInternal): Promise<void> {
    const { record, file, abortController } = out;
    const signal = abortController.signal;

    try {
      this.transitionState(record, 'TRANSFERRING');
      this.sendControlEnvelope('file.start', {
        transferId: record.transferId,
        totalChunks: record.totalChunks,
      });

      const startedMs = performance.now();
      for (let index = 0; index < record.totalChunks; index += 1) {
        if (signal.aborted || record.state !== 'TRANSFERRING') {
          return;
        }

        if (this.options.transport.getBufferedAmount() >= this.highWaterMarkBytes) {
          await this.options.transport.waitForLowBuffer(this.lowWaterMarkBytes, signal);
        }
        if (signal.aborted || record.state !== 'TRANSFERRING') {
          return;
        }

        const start = index * record.chunkSizeBytes;
        const end = Math.min(file.size, start + record.chunkSizeBytes);
        const chunkSlice = file.slice(start, end);
        const payload = new Uint8Array(await chunkSlice.arrayBuffer());

        const frameBuffer = encodeChunkFrame({
          protocolVersion: FILE_FRAME_PROTOCOL_VERSION,
          transferId: record.transferId,
          chunkIndex: index,
          totalChunks: record.totalChunks,
          payloadLength: payload.byteLength,
          finalChunk: index === record.totalChunks - 1,
          payload,
        });

        const sent = this.options.transport.sendFileChunk(frameBuffer);
        if (!sent) {
          if (ALLOWED_TRANSITIONS[record.state].has('FAILED')) {
            this.transitionState(record, 'FAILED', 'File DataChannel closed during transfer');
          }
          return;
        }

        record.chunksTransferred = index + 1;
        record.bytesTransferred = end;
        record.progressPercent = Math.min(99, Math.floor((end / record.fileSizeBytes) * 100));
        const elapsedSec = Math.max(0.001, (performance.now() - startedMs) / 1000);
        record.throughputBps = Math.round((end * 8) / elapsedSec);
        this.options.onTransferChange?.({ ...record });
      }

      if (signal.aborted || record.state !== 'TRANSFERRING') {
        return;
      }

      this.transitionState(record, 'VERIFYING');
      this.sendControlEnvelope('file.complete', {
        transferId: record.transferId,
        sha256: record.expectedSha256,
      });
    } catch (error) {
      if (!signal.aborted && ALLOWED_TRANSITIONS[record.state].has('FAILED')) {
        this.transitionState(
          record,
          'FAILED',
          error instanceof Error ? error.message : 'Transfer failed',
        );
      }
    }
  }
}
