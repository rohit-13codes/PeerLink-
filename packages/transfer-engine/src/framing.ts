export const FILE_FRAME_PROTOCOL_VERSION = 1 as const;
export const FILE_FRAME_HEADER_BYTES = 30;

export interface FileChunkFrame {
  protocolVersion: number;
  transferId: string;
  chunkIndex: number;
  totalChunks: number;
  payloadLength: number;
  finalChunk: boolean;
  payload: Uint8Array;
}

function uuidToBytes(uuid: string): Uint8Array {
  const hex = uuid.replace(/-/g, '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex)) {
    throw new Error(`Invalid transferId UUID: ${uuid}`);
  }
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToUuid(bytes: Uint8Array): string {
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Binary chunk frame layout (30-byte big-endian header + payload):
 * [0]      protocolVersion (uint8)
 * [1..16]  transferId      (16 bytes UUID)
 * [17..20] chunkIndex      (uint32)
 * [21..24] totalChunks     (uint32)
 * [25..28] payloadLength   (uint32)
 * [29]     finalChunk      (uint8: 0 or 1)
 * [30..]   payload         (payloadLength bytes)
 */
export function encodeChunkFrame(frame: FileChunkFrame): ArrayBuffer {
  if (frame.protocolVersion !== FILE_FRAME_PROTOCOL_VERSION) {
    throw new Error(`Unsupported frame protocol version: ${frame.protocolVersion}`);
  }
  if (frame.payload.byteLength !== frame.payloadLength) {
    throw new Error('Frame payloadLength does not match payload byteLength');
  }

  const totalBytes = FILE_FRAME_HEADER_BYTES + frame.payloadLength;
  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  view.setUint8(0, frame.protocolVersion);
  bytes.set(uuidToBytes(frame.transferId), 1);
  view.setUint32(17, frame.chunkIndex, false);
  view.setUint32(21, frame.totalChunks, false);
  view.setUint32(25, frame.payloadLength, false);
  view.setUint8(29, frame.finalChunk ? 1 : 0);
  bytes.set(frame.payload, FILE_FRAME_HEADER_BYTES);

  return buffer;
}

export function decodeChunkFrame(buffer: ArrayBuffer): FileChunkFrame {
  if (buffer.byteLength < FILE_FRAME_HEADER_BYTES) {
    throw new Error('Chunk frame shorter than 30-byte header');
  }

  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const protocolVersion = view.getUint8(0);
  if (protocolVersion !== FILE_FRAME_PROTOCOL_VERSION) {
    throw new Error(`Unsupported frame protocol version: ${protocolVersion}`);
  }

  const transferId = bytesToUuid(bytes.subarray(1, 17));
  const chunkIndex = view.getUint32(17, false);
  const totalChunks = view.getUint32(21, false);
  const payloadLength = view.getUint32(25, false);
  const finalChunk = view.getUint8(29) === 1;

  const expectedTotalBytes = FILE_FRAME_HEADER_BYTES + payloadLength;
  if (buffer.byteLength !== expectedTotalBytes) {
    throw new Error(
      `Chunk frame length mismatch: expected ${expectedTotalBytes}, got ${buffer.byteLength}`,
    );
  }
  if (totalChunks < 1 || chunkIndex >= totalChunks) {
    throw new Error(`Invalid chunk index ${chunkIndex} of ${totalChunks}`);
  }

  return {
    protocolVersion,
    transferId,
    chunkIndex,
    totalChunks,
    payloadLength,
    finalChunk,
    payload: bytes.slice(FILE_FRAME_HEADER_BYTES),
  };
}

export function sanitizeFileName(rawName: string): string {
  const base = rawName.split(/[/\\]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').replace(/^\.+/, '');
  const truncated = cleaned.slice(0, 180).trim();
  return truncated.length > 0 ? truncated : 'received-file.bin';
}
