import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { argon2idAsync } from '@noble/hashes/argon2';

const PEER_ID_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

const IS_TEST_ENV = process.env.NODE_ENV === 'test';
const ARGON2_M = IS_TEST_ENV ? 1024 : 19456; // 19 MiB OWASP Argon2id in dev/prod; fast KDF in test runs
const ARGON2_T = IS_TEST_ENV ? 1 : 2;
const ARGON2_P = 1;
const ARGON2_DKLEN = 32;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await argon2idAsync(password, salt, {
    m: ARGON2_M,
    t: ARGON2_T,
    p: ARGON2_P,
    dkLen: ARGON2_DKLEN,
  });

  const saltB64 = Buffer.from(salt).toString('base64');
  const hashB64 = Buffer.from(derived).toString('base64');
  return `$argon2id$v=19$m=${ARGON2_M},t=${ARGON2_T},p=${ARGON2_P}$${saltB64}$${hashB64}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  // Format: ['', 'argon2id', 'v=19', 'm=...,t=...,p=...', '<saltB64>', '<hashB64>']
  if (parts.length !== 6 || parts[1] !== 'argon2id') {
    return false;
  }

  const paramPart = parts[3] ?? '';
  const saltB64 = parts[4] ?? '';
  const expectedB64 = parts[5] ?? '';

  const paramMatch = /^m=(\d+),t=(\d+),p=(\d+)$/.exec(paramPart);
  if (!paramMatch) {
    return false;
  }

  const m = Number(paramMatch[1]);
  const t = Number(paramMatch[2]);
  const p = Number(paramMatch[3]);
  const salt = Buffer.from(saltB64, 'base64');
  const expected = Buffer.from(expectedB64, 'base64');
  if (salt.length < 8 || expected.length === 0) {
    return false;
  }

  const derived = await argon2idAsync(password, salt, {
    m,
    t,
    p,
    dkLen: expected.length,
  });

  const actual = Buffer.from(derived);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function generateOpaqueToken(byteLength = 32): string {
  return randomBytes(byteLength).toString('base64url');
}

function randomSegment(length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += PEER_ID_ALPHABET[randomInt(0, PEER_ID_ALPHABET.length)]!;
  }
  return out;
}

/** Generate a non-sequential application Peer ID (e.g., PL-7K92-AB31). */
export function generatePeerId(): string {
  return `PL-${randomSegment(4)}-${randomSegment(4)}`;
}

/** Compute SHA-256 fingerprint over decoded SPKI public key bytes (or UTF-8 fallback). */
export function computeKeyFingerprint(publicKeyBase64: string): string {
  const rawBytes = Buffer.from(publicKeyBase64, 'base64');
  const hashInput = rawBytes.length > 0 ? rawBytes : Buffer.from(publicKeyBase64, 'utf8');
  return createHash('sha256').update(hashInput).digest('hex');
}
