import { z } from 'zod';

export const PROTOCOL_VERSION = 1 as const;
export const MAX_CHAT_TEXT_LENGTH = 16_384;
export const MAX_ENVELOPE_BYTES = 32_768;

const PEER_ID_REGEX = /^PL-[23456789A-HJ-NP-Z]{4}-[23456789A-HJ-NP-Z]{4}$/;

const baseFields = {
  version: z.literal(PROTOCOL_VERSION),
  messageId: z.string().uuid(),
  sessionId: z.string().min(1).max(128),
  senderPeerId: z.string().regex(PEER_ID_REGEX),
  sentAt: z.string().datetime({ offset: true }),
};

export const chatMessageEnvelopeSchema = z
  .object({
    ...baseFields,
    type: z.literal('chat.message'),
    payload: z
      .object({
        text: z.string().min(1).max(MAX_CHAT_TEXT_LENGTH),
      })
      .strict(),
  })
  .strict();

export const chatAckEnvelopeSchema = z
  .object({
    ...baseFields,
    type: z.literal('chat.ack'),
    payload: z
      .object({
        acknowledgedMessageId: z.string().uuid(),
        receivedAt: z.string().datetime({ offset: true }),
      })
      .strict(),
  })
  .strict();

export const controlPingEnvelopeSchema = z
  .object({
    ...baseFields,
    type: z.literal('control.ping'),
    payload: z.object({}).strict(),
  })
  .strict();

export const controlPongEnvelopeSchema = z
  .object({
    ...baseFields,
    type: z.literal('control.pong'),
    payload: z
      .object({
        pingMessageId: z.string().uuid(),
      })
      .strict(),
  })
  .strict();

export const identityChallengeEnvelopeSchema = z
  .object({
    ...baseFields,
    type: z.literal('identity.challenge'),
    payload: z
      .object({
        nonce: z.string().min(16).max(128),
      })
      .strict(),
  })
  .strict();

export const identityProofEnvelopeSchema = z
  .object({
    ...baseFields,
    type: z.literal('identity.proof'),
    payload: z
      .object({
        nonce: z.string().min(16).max(128),
        publicKey: z.string().min(32).max(4096),
        signature: z.string().min(32).max(1024),
      })
      .strict(),
  })
  .strict();

export const fileOfferEnvelopeSchema = z
  .object({
    ...baseFields,
    type: z.literal('file.offer'),
    payload: z
      .object({
        transferId: z.string().uuid(),
        fileName: z.string().min(1).max(255),
        mimeHint: z.string().max(128),
        fileSizeBytes: z.number().int().min(1),
        chunkSizeBytes: z.number().int().min(1024).max(262_144),
        totalChunks: z.number().int().min(1),
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .strict(),
  })
  .strict();

export const fileAcceptEnvelopeSchema = z
  .object({
    ...baseFields,
    type: z.literal('file.accept'),
    payload: z.object({ transferId: z.string().uuid() }).strict(),
  })
  .strict();

export const fileRejectEnvelopeSchema = z
  .object({
    ...baseFields,
    type: z.literal('file.reject'),
    payload: z
      .object({
        transferId: z.string().uuid(),
        reason: z.string().max(200).optional(),
      })
      .strict(),
  })
  .strict();

export const fileStartEnvelopeSchema = z
  .object({
    ...baseFields,
    type: z.literal('file.start'),
    payload: z
      .object({
        transferId: z.string().uuid(),
        totalChunks: z.number().int().min(1),
      })
      .strict(),
  })
  .strict();

export const transferProgressEnvelopeSchema = z
  .object({
    ...baseFields,
    type: z.literal('transfer.progress'),
    payload: z
      .object({
        transferId: z.string().uuid(),
        chunksReceived: z.number().int().min(0),
        bytesReceived: z.number().int().min(0),
      })
      .strict(),
  })
  .strict();

export const fileCompleteEnvelopeSchema = z
  .object({
    ...baseFields,
    type: z.literal('file.complete'),
    payload: z
      .object({
        transferId: z.string().uuid(),
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
        verified: z.boolean().optional(),
      })
      .strict(),
  })
  .strict();

export const fileCancelEnvelopeSchema = z
  .object({
    ...baseFields,
    type: z.literal('file.cancel'),
    payload: z
      .object({
        transferId: z.string().uuid(),
        reason: z.string().max(200).optional(),
      })
      .strict(),
  })
  .strict();

export const dataChannelEnvelopeSchema = z.discriminatedUnion('type', [
  chatMessageEnvelopeSchema,
  chatAckEnvelopeSchema,
  controlPingEnvelopeSchema,
  controlPongEnvelopeSchema,
  identityChallengeEnvelopeSchema,
  identityProofEnvelopeSchema,
  fileOfferEnvelopeSchema,
  fileAcceptEnvelopeSchema,
  fileRejectEnvelopeSchema,
  fileStartEnvelopeSchema,
  transferProgressEnvelopeSchema,
  fileCompleteEnvelopeSchema,
  fileCancelEnvelopeSchema,
]);

export type DataChannelEnvelope = z.infer<typeof dataChannelEnvelopeSchema>;
export type ChatMessageEnvelope = z.infer<typeof chatMessageEnvelopeSchema>;
export type ChatAckEnvelope = z.infer<typeof chatAckEnvelopeSchema>;

function generateMessageUuid(): string {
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

export function createEnvelope<T extends DataChannelEnvelope['type']>(
  type: T,
  meta: { sessionId: string; senderPeerId: string; messageId?: string; sentAt?: string },
  payload: Extract<DataChannelEnvelope, { type: T }>['payload'],
): Extract<DataChannelEnvelope, { type: T }> {
  return {
    version: PROTOCOL_VERSION,
    type,
    messageId: meta.messageId ?? generateMessageUuid(),
    sessionId: meta.sessionId,
    senderPeerId: meta.senderPeerId,
    sentAt: meta.sentAt ?? new Date().toISOString(),
    payload,
  } as Extract<DataChannelEnvelope, { type: T }>;
}

export type ParseEnvelopeResult =
  | { ok: true; envelope: DataChannelEnvelope }
  | { ok: false; error: string };

export function parseDataChannelEnvelope(
  rawJson: string,
  expected?: { senderPeerId?: string; sessionId?: string },
): ParseEnvelopeResult {
  const byteLength = new TextEncoder().encode(rawJson).byteLength;
  if (byteLength > MAX_ENVELOPE_BYTES) {
    return { ok: false, error: `Envelope exceeds ${MAX_ENVELOPE_BYTES} byte cap` };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Malformed JSON payload' };
  }

  const validated = dataChannelEnvelopeSchema.safeParse(parsedJson);
  if (!validated.success) {
    return { ok: false, error: 'Envelope failed schema validation' };
  }

  const envelope = validated.data;
  if (expected?.senderPeerId && envelope.senderPeerId !== expected.senderPeerId) {
    return { ok: false, error: 'Sender Peer ID does not match authenticated session peer' };
  }
  if (expected?.sessionId && envelope.sessionId !== expected.sessionId) {
    return { ok: false, error: 'Session ID does not match active session' };
  }

  return { ok: true, envelope };
}

export class MessageDeduplicator {
  private readonly seen = new Set<string>();
  private readonly order: string[] = [];

  constructor(private readonly maxEntries = 2000) {}

  hasSeen(messageId: string): boolean {
    return this.seen.has(messageId);
  }

  /** Returns true if messageId is new (and records it), false if already seen. */
  checkAndMark(messageId: string): boolean {
    if (this.seen.has(messageId)) {
      return false;
    }
    this.seen.add(messageId);
    this.order.push(messageId);
    if (this.order.length > this.maxEntries) {
      const oldest = this.order.shift();
      if (oldest) {
        this.seen.delete(oldest);
      }
    }
    return true;
  }
}
