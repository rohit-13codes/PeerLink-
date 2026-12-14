import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ServerSignalingMessage } from '@peerlink/shared-types';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createApp } from '../app.js';
import { InMemoryIdentityStore } from '../repositories/store.js';
import { attachSignalingServer, type SignalingController } from './signalingServer.js';

interface TestHarness {
  httpServer: HttpServer;
  signaling: SignalingController;
  baseUrl: string;
  wsUrl: string;
  store: InMemoryIdentityStore;
}

function extractSessionCookie(setCookieHeader: string[] | string | undefined): string {
  const arr = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
  const raw = arr.find((c) => c.startsWith('peerlink_session='));
  if (!raw) throw new Error('Missing peerlink_session cookie');
  return raw.split(';')[0]!;
}

async function createTestHarness(): Promise<TestHarness> {
  const store = new InMemoryIdentityStore();
  let disconnectFn: (id: string) => void = () => undefined;
  const app = createApp({
    identityStore: store,
    onSessionRevoked: (id) => disconnectFn(id),
  });
  const httpServer = createServer(app);
  const signaling = attachSignalingServer(httpServer, {
    getStore: () => store,
    allowedOrigins: ['http://localhost:5173'],
    authTimeoutMs: 500,
    heartbeatIntervalMs: 60_000,
  });
  disconnectFn = signaling.disconnectAuthSession;

  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
  const address = httpServer.address() as AddressInfo;

  return {
    httpServer,
    signaling,
    baseUrl: `http://127.0.0.1:${address.port}`,
    wsUrl: `ws://127.0.0.1:${address.port}/ws`,
    store,
  };
}

class TestWsClient {
  private readonly queue: ServerSignalingMessage[] = [];
  private readonly waiters: Array<(msg: ServerSignalingMessage) => void> = [];

  constructor(public readonly ws: WebSocket) {
    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString('utf8')) as ServerSignalingMessage;
      const waiter = this.waiters.shift();
      if (waiter) {
        waiter(msg);
      } else {
        this.queue.push(msg);
      }
    });
  }

  nextMessage(predicate?: (msg: ServerSignalingMessage) => boolean, timeoutMs = 3000): Promise<ServerSignalingMessage> {
    if (!predicate && this.queue.length > 0) {
      return Promise.resolve(this.queue.shift()!);
    }
    if (predicate) {
      const idx = this.queue.findIndex(predicate);
      if (idx >= 0) {
        const [found] = this.queue.splice(idx, 1);
        return Promise.resolve(found!);
      }
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Timed out waiting for WebSocket message'));
      }, timeoutMs);

      const check = (msg: ServerSignalingMessage) => {
        if (!predicate || predicate(msg)) {
          clearTimeout(timer);
          resolve(msg);
        } else {
          this.queue.push(msg);
          this.waiters.push(check);
        }
      };

      this.waiters.push(check);
    });
  }

  send(payload: unknown): void {
    this.ws.send(typeof payload === 'string' ? payload : JSON.stringify(payload));
  }
}

async function connectWs(
  wsUrl: string,
  opts: { cookie?: string; origin?: string } = {},
): Promise<TestWsClient> {
  const ws = new WebSocket(wsUrl, {
    headers: {
      ...(opts.cookie ? { Cookie: opts.cookie } : {}),
      ...(opts.origin ? { Origin: opts.origin } : { Origin: 'http://localhost:5173' }),
    },
  });
  const client = new TestWsClient(ws);
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', (err) => reject(err));
    ws.once('unexpected-response', (_req, res) => {
      reject(new Error(`HTTP ${res.statusCode}`));
    });
  });
  return client;
}

describe('Phase 3 — WebSocket Signaling Server & Security', () => {
  const activeHarnesses: TestHarness[] = [];

  afterEach(async () => {
    while (activeHarnesses.length > 0) {
      const h = activeHarnesses.pop()!;
      await h.signaling.close();
      await new Promise<void>((resolve) => h.httpServer.close(() => resolve()));
    }
  });

  it('rejects disallowed Origin headers on upgrade and unauthenticated signaling frames', async () => {
    const h = await createTestHarness();
    activeHarnesses.push(h);

    await expect(
      connectWs(h.wsUrl, { origin: 'https://evil.example' }),
    ).rejects.toThrow('HTTP 403');

    const unauth = await connectWs(h.wsUrl);
    unauth.send({ type: 'peer:request', targetPeerId: 'PL-2345-ABCD' });
    const errMsg = await unauth.nextMessage((m) => m.type === 'error');
    expect(errMsg).toMatchObject({ type: 'error', code: 'UNAUTHORIZED' });
  });

  it('completes presence, request/accept, authorized SDP/ICE relay, blocks third-party injection, and revokes on logout', async () => {
    const h = await createTestHarness();
    activeHarnesses.push(h);

    const aliceReg = await request(h.baseUrl).post('/api/auth/register').send({
      email: 'alice@example.com',
      password: 'Password1234',
      displayName: 'Alice',
    });
    const bobReg = await request(h.baseUrl).post('/api/auth/register').send({
      email: 'bob@example.com',
      password: 'Password1234',
      displayName: 'Bob',
    });
    const eveReg = await request(h.baseUrl).post('/api/auth/register').send({
      email: 'eve@example.com',
      password: 'Password1234',
      displayName: 'Eve',
    });

    const alicePeerId = aliceReg.body.user.peerProfile.peerId as string;
    const bobPeerId = bobReg.body.user.peerProfile.peerId as string;

    const aliceCookie = extractSessionCookie(aliceReg.headers['set-cookie']);
    const bobCookie = extractSessionCookie(bobReg.headers['set-cookie']);
    const eveCookie = extractSessionCookie(eveReg.headers['set-cookie']);

    const aliceWs = await connectWs(h.wsUrl, { cookie: aliceCookie });
    const aliceAuth = await aliceWs.nextMessage((m) => m.type === 'auth:ok');
    expect(aliceAuth).toMatchObject({ type: 'auth:ok', peerId: alicePeerId });

    const bobWs = await connectWs(h.wsUrl, { cookie: bobCookie });
    const bobAuth = await bobWs.nextMessage((m) => m.type === 'auth:ok');
    expect(bobAuth).toMatchObject({
      type: 'auth:ok',
      peerId: bobPeerId,
      onlinePeerIds: [alicePeerId],
    });

    const alicePresence = await aliceWs.nextMessage((m) => m.type === 'presence:update');
    expect(alicePresence).toMatchObject({
      type: 'presence:update',
      peerId: bobPeerId,
      online: true,
    });

    const eveWs = await connectWs(h.wsUrl, { cookie: eveCookie });
    await eveWs.nextMessage((m) => m.type === 'auth:ok');

    // Bob requests connection to Alice
    bobWs.send({ type: 'peer:request', targetPeerId: alicePeerId });
    const bobRequested = await bobWs.nextMessage((m) => m.type === 'peer:requested');
    expect(bobRequested.type).toBe('peer:requested');
    if (bobRequested.type !== 'peer:requested') throw new Error('unexpected');
    const sessionId = bobRequested.sessionId;

    const aliceIncoming = await aliceWs.nextMessage((m) => m.type === 'peer:request');
    expect(aliceIncoming).toMatchObject({
      type: 'peer:request',
      sessionId,
      from: { peerId: bobPeerId, displayName: 'Bob' },
    });

    // Unauthorized SDP before accept is blocked
    bobWs.send({
      type: 'rtc:offer',
      sessionId,
      sdp: { type: 'offer', sdp: 'v=0...' },
    });
    const preAcceptErr = await bobWs.nextMessage((m) => m.type === 'error');
    expect(preAcceptErr).toMatchObject({ type: 'error', code: 'INVALID_STATE' });

    // Alice accepts
    aliceWs.send({ type: 'peer:accept', sessionId });
    const bobAccepted = await bobWs.nextMessage((m) => m.type === 'peer:accept');
    const aliceAccepted = await aliceWs.nextMessage((m) => m.type === 'peer:accept');
    expect(bobAccepted).toMatchObject({ type: 'peer:accept', sessionId, peer: { peerId: alicePeerId } });
    expect(aliceAccepted).toMatchObject({ type: 'peer:accept', sessionId, peer: { peerId: bobPeerId } });

    // Eve attempts to inject an SDP offer into Alice-Bob's session -> FORBIDDEN
    eveWs.send({
      type: 'rtc:offer',
      sessionId,
      sdp: { type: 'offer', sdp: 'v=0 spoofed' },
    });
    const eveErr = await eveWs.nextMessage((m) => m.type === 'error');
    expect(eveErr).toMatchObject({ type: 'error', code: 'FORBIDDEN' });

    // Malformed JSON rejected safely
    eveWs.send('not-valid-json{');
    const jsonErr = await eveWs.nextMessage((m) => m.type === 'error');
    expect(jsonErr).toMatchObject({ type: 'error', code: 'INVALID_JSON' });

    // Authorized SDP offer / answer / ICE relay
    bobWs.send({
      type: 'rtc:offer',
      sessionId,
      sdp: { type: 'offer', sdp: 'v=0 offer-sdp' },
    });
    const relayedOffer = await aliceWs.nextMessage((m) => m.type === 'rtc:offer');
    expect(relayedOffer).toMatchObject({
      type: 'rtc:offer',
      sessionId,
      fromPeerId: bobPeerId,
      sdp: { type: 'offer', sdp: 'v=0 offer-sdp' },
    });

    aliceWs.send({
      type: 'rtc:answer',
      sessionId,
      sdp: { type: 'answer', sdp: 'v=0 answer-sdp' },
    });
    const relayedAnswer = await bobWs.nextMessage((m) => m.type === 'rtc:answer');
    expect(relayedAnswer).toMatchObject({
      type: 'rtc:answer',
      sessionId,
      fromPeerId: alicePeerId,
      sdp: { type: 'answer', sdp: 'v=0 answer-sdp' },
    });

    bobWs.send({
      type: 'rtc:ice',
      sessionId,
      candidate: { candidate: 'candidate:1 1 UDP 2122252543 192.168.1.10 50000 typ host' },
    });
    const relayedIce = await aliceWs.nextMessage((m) => m.type === 'rtc:ice');
    expect(relayedIce).toMatchObject({
      type: 'rtc:ice',
      sessionId,
      fromPeerId: bobPeerId,
    });

    // Clean session close
    bobWs.send({ type: 'peer:close', sessionId, reason: 'done' });
    const aliceClosed = await aliceWs.nextMessage((m) => m.type === 'peer:close');
    expect(aliceClosed).toMatchObject({
      type: 'peer:close',
      sessionId,
      byPeerId: bobPeerId,
      reason: 'done',
    });

    // Logout immediately disconnects active signaling WebSocket
    const bobSocketClosed = new Promise<number>((resolve) => {
      bobWs.ws.once('close', (code) => resolve(code));
    });
    const logoutRes = await request(h.baseUrl)
      .post('/api/auth/logout')
      .set('Cookie', bobCookie);
    expect(logoutRes.status).toBe(204);
    expect(await bobSocketClosed).toBe(4001);

    aliceWs.ws.close();
    eveWs.ws.close();
  });
});
