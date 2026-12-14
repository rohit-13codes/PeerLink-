import { describe, expect, it } from 'vitest';
import {
  exportSpkiAndFingerprint,
  signChallengeWithPrivateKey,
  verifyPeerIdentityProof,
} from '../services/identityKeys';

describe('ECDSA Peer Identity Verification (Phase 8 / E2E-12)', () => {
  it('verifies a genuine signed peer challenge and rejects substituted keys or signatures', async () => {
    const aliceKeys = await globalThis.crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign', 'verify'],
    );
    const eveKeys = await globalThis.crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign', 'verify'],
    );

    const aliceInfo = await exportSpkiAndFingerprint(aliceKeys.publicKey);
    const eveInfo = await exportSpkiAndFingerprint(eveKeys.publicKey);
    const sessionId = '550e8400-e29b-41d4-a716-446655440000';
    const peerId = 'PL-7K92-AB3C';
    const nonce = '0123456789abcdef0123456789abcdef';

    const genuineSig = await signChallengeWithPrivateKey(
      aliceKeys.privateKey,
      sessionId,
      peerId,
      nonce,
    );

    const okResult = await verifyPeerIdentityProof({
      sessionId,
      expectedPeerId: peerId,
      expectedPublicKey: aliceInfo.publicKeyBase64,
      expectedFingerprint: aliceInfo.fingerprint,
      nonce,
      publicKey: aliceInfo.publicKeyBase64,
      signature: genuineSig,
    });
    expect(okResult).toBe('verified');

    // Substituted key attack (E2E-12)
    const eveSig = await signChallengeWithPrivateKey(
      eveKeys.privateKey,
      sessionId,
      peerId,
      nonce,
    );
    const mismatchResult = await verifyPeerIdentityProof({
      sessionId,
      expectedPeerId: peerId,
      expectedPublicKey: aliceInfo.publicKeyBase64,
      expectedFingerprint: aliceInfo.fingerprint,
      nonce,
      publicKey: eveInfo.publicKeyBase64,
      signature: eveSig,
    });
    expect(mismatchResult).toBe('mismatch');

    // Replay with wrong nonce
    const wrongNonceResult = await verifyPeerIdentityProof({
      sessionId,
      expectedPeerId: peerId,
      expectedPublicKey: aliceInfo.publicKeyBase64,
      expectedFingerprint: aliceInfo.fingerprint,
      nonce: 'ffffffffffffffffffffffffffffffff',
      publicKey: aliceInfo.publicKeyBase64,
      signature: genuineSig,
    });
    expect(wrongNonceResult).toBe('mismatch');
  });
});
