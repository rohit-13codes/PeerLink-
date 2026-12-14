import { describe, expect, it } from 'vitest';
import {
  MAX_CHAT_TEXT_LENGTH,
  MessageDeduplicator,
  createEnvelope,
  parseDataChannelEnvelope,
} from './protocol.js';

const ALICE_PEER = 'PL-7K92-AB3C';
const BOB_PEER = 'PL-8M34-CD56';
const SESSION_ID = '550e8400-e29b-41d4-a716-446655440000';

describe('@peerlink/messaging-protocol (Phase 5)', () => {
  it('creates and validates chat.message and chat.ack envelopes', () => {
    const msg = createEnvelope(
      'chat.message',
      { sessionId: SESSION_ID, senderPeerId: ALICE_PEER },
      { text: 'Hello Bob! 👋' },
    );
    const parsedMsg = parseDataChannelEnvelope(JSON.stringify(msg), {
      senderPeerId: ALICE_PEER,
      sessionId: SESSION_ID,
    });
    expect(parsedMsg.ok).toBe(true);
    if (!parsedMsg.ok || parsedMsg.envelope.type !== 'chat.message') throw new Error('unexpected');
    expect(parsedMsg.envelope.payload.text).toBe('Hello Bob! 👋');

    const ack = createEnvelope(
      'chat.ack',
      { sessionId: SESSION_ID, senderPeerId: BOB_PEER },
      { acknowledgedMessageId: msg.messageId, receivedAt: new Date().toISOString() },
    );
    const parsedAck = parseDataChannelEnvelope(JSON.stringify(ack), {
      senderPeerId: BOB_PEER,
      sessionId: SESSION_ID,
    });
    expect(parsedAck.ok).toBe(true);
  });

  it('rejects wrong version, extra fields, oversized text, and senderPeerId spoofing', () => {
    const valid = createEnvelope(
      'chat.message',
      { sessionId: SESSION_ID, senderPeerId: ALICE_PEER },
      { text: 'Hi' },
    );

    const wrongVersion = parseDataChannelEnvelope(JSON.stringify({ ...valid, version: 2 }));
    expect(wrongVersion.ok).toBe(false);

    const extraField = parseDataChannelEnvelope(
      JSON.stringify({ ...valid, unexpectedField: true }),
    );
    expect(extraField.ok).toBe(false);

    const spoofedSender = parseDataChannelEnvelope(JSON.stringify(valid), {
      senderPeerId: BOB_PEER,
    });
    expect(spoofedSender.ok).toBe(false);

    const oversized = parseDataChannelEnvelope(
      JSON.stringify({
        ...valid,
        payload: { text: 'a'.repeat(MAX_CHAT_TEXT_LENGTH + 1) },
      }),
    );
    expect(oversized.ok).toBe(false);
  });

  it('deduplicates repeated messageIds and bounds memory', () => {
    const dedup = new MessageDeduplicator(2);
    expect(dedup.checkAndMark('m1')).toBe(true);
    expect(dedup.checkAndMark('m1')).toBe(false);
    expect(dedup.checkAndMark('m2')).toBe(true);
    expect(dedup.checkAndMark('m3')).toBe(true);
    // m1 was evicted once capacity 2 was exceeded
    expect(dedup.hasSeen('m1')).toBe(false);
    expect(dedup.hasSeen('m3')).toBe(true);
  });
});
