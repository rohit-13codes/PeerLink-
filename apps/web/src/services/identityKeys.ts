import { hasIndexedDb, openPeerLinkDb } from './localDb';

export interface LocalIdentityKeyInfo {
  publicKeyBase64: string;
  fingerprint: string;
}

interface StoredKeyRecord {
  peerId: string;
  keyPair: CryptoKeyPair;
  publicKeyBase64: string;
  fingerprint: string;
  createdAt: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function generateRandomNonce(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export function buildIdentityChallengeBytes(
  sessionId: string,
  peerId: string,
  nonce: string,
): Uint8Array {
  return new TextEncoder().encode(`PeerLink-Identity:${sessionId}:${peerId}:${nonce}`);
}

export async function exportSpkiAndFingerprint(
  publicKey: CryptoKey,
): Promise<LocalIdentityKeyInfo> {
  const spki = new Uint8Array(await globalThis.crypto.subtle.exportKey('spki', publicKey));
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', spki));
  return {
    publicKeyBase64: bytesToBase64(spki),
    fingerprint: bytesToHex(digest),
  };
}

export async function signChallengeWithPrivateKey(
  privateKey: CryptoKey,
  sessionId: string,
  peerId: string,
  nonce: string,
): Promise<string> {
  const data = buildIdentityChallengeBytes(sessionId, peerId, nonce);
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    data as BufferSource,
  );
  return bytesToBase64(new Uint8Array(sig));
}

async function readStoredIdentity(db: IDBDatabase, peerId: string): Promise<StoredKeyRecord | null> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('identity_material', 'readonly');
    const req = tx.objectStore('identity_material').get(peerId);
    req.onsuccess = () => resolve((req.result as StoredKeyRecord | undefined) ?? null);
    req.onerror = () => reject(req.error ?? new Error('Failed to read identity key'));
  });
}

async function writeStoredIdentity(db: IDBDatabase, record: StoredKeyRecord): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('identity_material', 'readwrite');
    tx.objectStore('identity_material').put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to persist identity key'));
  });
}

/**
 * Ensure a non-extractable ECDSA P-256 keypair exists in IndexedDB for this Peer ID.
 * Returns null if WebCrypto or IndexedDB is unavailable in the environment.
 */
export async function ensureLocalIdentityKey(
  peerId: string,
  forceRotate = false,
): Promise<LocalIdentityKeyInfo | null> {
  if (typeof globalThis.crypto?.subtle === 'undefined' || !hasIndexedDb()) {
    return null;
  }

  const db = await openPeerLinkDb();
  try {
    if (!forceRotate) {
      const existing = await readStoredIdentity(db, peerId);
      if (existing) {
        return {
          publicKeyBase64: existing.publicKeyBase64,
          fingerprint: existing.fingerprint,
        };
      }
    }

    const keyPair = await globalThis.crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign', 'verify'],
    );
    const info = await exportSpkiAndFingerprint(keyPair.publicKey);
    await writeStoredIdentity(db, {
      peerId,
      keyPair,
      publicKeyBase64: info.publicKeyBase64,
      fingerprint: info.fingerprint,
      createdAt: new Date().toISOString(),
    });
    return info;
  } finally {
    db.close();
  }
}

export async function signIdentityChallenge(
  peerId: string,
  sessionId: string,
  nonce: string,
): Promise<{ publicKeyBase64: string; signatureBase64: string } | null> {
  if (typeof globalThis.crypto?.subtle === 'undefined' || !hasIndexedDb()) {
    return null;
  }

  const db = await openPeerLinkDb();
  try {
    let record = await readStoredIdentity(db, peerId);
    if (!record) {
      const keyPair = await globalThis.crypto.subtle.generateKey(
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['sign', 'verify'],
      );
      const info = await exportSpkiAndFingerprint(keyPair.publicKey);
      record = {
        peerId,
        keyPair,
        publicKeyBase64: info.publicKeyBase64,
        fingerprint: info.fingerprint,
        createdAt: new Date().toISOString(),
      };
      await writeStoredIdentity(db, record);
    }

    const signatureBase64 = await signChallengeWithPrivateKey(
      record.keyPair.privateKey,
      sessionId,
      peerId,
      nonce,
    );
    return {
      publicKeyBase64: record.publicKeyBase64,
      signatureBase64,
    };
  } finally {
    db.close();
  }
}

export async function verifyPeerIdentityProof(params: {
  sessionId: string;
  expectedPeerId: string;
  expectedPublicKey: string | null;
  expectedFingerprint: string | null;
  nonce: string;
  publicKey: string;
  signature: string;
}): Promise<'verified' | 'mismatch'> {
  if (
    typeof globalThis.crypto?.subtle === 'undefined' ||
    !params.expectedPublicKey ||
    !params.expectedFingerprint
  ) {
    return 'mismatch';
  }

  if (params.publicKey !== params.expectedPublicKey) {
    return 'mismatch';
  }

  try {
    const spkiBytes = base64ToBytes(params.publicKey);
    const digest = new Uint8Array(
      await globalThis.crypto.subtle.digest('SHA-256', spkiBytes as BufferSource),
    );
    const computedFingerprint = bytesToHex(digest);
    if (computedFingerprint !== params.expectedFingerprint) {
      return 'mismatch';
    }

    const importedKey = await globalThis.crypto.subtle.importKey(
      'spki',
      spkiBytes as BufferSource,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );

    const payloadBytes = buildIdentityChallengeBytes(
      params.sessionId,
      params.expectedPeerId,
      params.nonce,
    );
    const sigBytes = base64ToBytes(params.signature);

    const valid = await globalThis.crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      importedKey,
      sigBytes as BufferSource,
      payloadBytes as BufferSource,
    );

    return valid ? 'verified' : 'mismatch';
  } catch {
    return 'mismatch';
  }
}

export function formatFingerprintShort(fingerprint: string | null): string {
  if (!fingerprint) return 'Not registered';
  const upper = fingerprint.toUpperCase().slice(0, 24);
  return upper.match(/.{1,4}/g)?.join(' ') ?? upper;
}
