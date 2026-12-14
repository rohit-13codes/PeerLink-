import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ServerSignalingMessage } from '@peerlink/shared-types';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createApp } from '../app.js';
import { InMemoryIdentityStore } from '../repositories/store.js';
import { attachSignalingServer, type SignalingController } from './signalingServer.js';

interface Harness {
  httpServer: HttpServer;
  signaling: SignalingController;
  baseUrl: string;
  wsUrl: string;
}

function extractCookie(header: string[] | string | undefined): string {
  const arr = Array.isArray(header) ? header : header ? [header] : [];
  const raw = arr.find((c) => c.startsWith('peerlink_session='));
  if (!raw) throw new Error('Missing peerlink_session cookie');
  return raw.split(';')[0]!;
}

class WsProbe {
  private readonly queue: ServerSignalingMessage[] = [];
  private readonly waiters: Array<(msg: ServerSignalingMessage) => void> = [];

  constructor(public readonly ws: WebSocket) {
    ws.on('error', () => undefined);
    ws.on('message', (raw) => {
      const parsed = JSON.parse(raw.toString()) as ServerSignalingMessage;
      const idx = this.waiters.findIndex(() => true);
      if (idx >= 0) {
        const waiter = this.waiters.shift()!;
        waiter(parsed);
      } else {
        this.queue.push(parsed);
      }
    });
  }

  waitFor(
    predicate: (msg: ServerSignalingMessage) => boolean,
    timeoutMs = 5000,
  ): Promise<ServerSignalingMessage> {
    const queuedIdx = this.queue.findIndex(predicate);
    if (queuedIdx >= 0) {
      const [found] = this.queue.splice(queuedIdx, 1);
      return Promise.resolve(found!);
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(
          new Error(
            `Timed out waiting for WS message (readyState=${this.ws.readyState}, queue=${JSON.stringify(this.queue.map((m) => m.type))})`,
          ),
        );
      }, timeoutMs);

      const check = (msg: ServerSignalingMessage) => {
        if (predicate(msg)) {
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
}

describe('Phase 13 — Signaling Security Controls & Concurrent Load Benchmark', () => {
  const harnesses: Harness[] = [];

  afterEach(async () => {
    while (harnesses.length > 0) {
      const h = harnesses.pop()!;
      await h.signaling.close();
      await new Promise<void>((resolve) => h.httpServer.close(() => resolve()));
    }
  });

  async function bootHarness(rateLimitMaxMessages = 60): Promise<Harness> {
    const store = new InMemoryIdentityStore();
    const app = createApp({ identityStore: store });
    const httpServer = createServer(app);
    const signaling = attachSignalingServer(httpServer, {
      getStore: () => store,
      allowedOrigins: ['http://localhost:5173'],
      rateLimitMaxMessages,
      rateLimitWindowMs: 10_000,
      heartbeatIntervalMs: 60_000,
    });
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
    const port = (httpServer.address() as AddressInfo).port;
    const h: Harness = {
      httpServer,
      signaling,
      baseUrl: `http://127.0.0.1:${port}`,
      wsUrl: `ws://127.0.0.1:${port}/ws`,
    };
    harnesses.push(h);
    return h;
  }

  it('rejects disallowed Origin, oversized (>64 KiB) WS frames, and enforces rate limits safely (E2E-11)', async () => {
    const h = await bootHarness(4);

    const regRes = await request(h.baseUrl).post('/api/auth/register').send({
      email: 'sec-test@example.com',
      password: 'StrongPassword99',
      displayName: 'SecTester',
    });
    const cookie = extractCookie(regRes.headers['set-cookie']);

    // 1. Disallowed origin must fail upgrade before entering authenticated session
    await expect(
      new Promise<void>((resolve, reject) => {
        const evilWs = new WebSocket(h.wsUrl, {
          headers: { Origin: 'https://evil.example.net', Cookie: cookie },
        });
        evilWs.once('open', () => reject(new Error('Should have rejected disallowed origin')));
        evilWs.once('unexpected-response', () => resolve());
        evilWs.once('error', () => resolve());
      }),
    ).resolves.toBeUndefined();

    // 2. Oversized payload (> 64 KiB) closes socket without crashing server
    const wsBig = new WebSocket(h.wsUrl, {
      headers: { Origin: 'http://localhost:5173', Cookie: cookie },
    });
    const bigProbe = new WsProbe(wsBig);
    await bigProbe.waitFor((m) => m.type === 'auth:ok');

    const closeCodePromise = new Promise<number>((resolve) => {
      wsBig.once('close', (code) => resolve(code));
    });
    wsBig.send(JSON.stringify({ type: 'peer:request', targetPeerId: 'PL-AAAA-AAAA', pad: 'x'.repeat(70 * 1024) }));
    const closeCode = await closeCodePromise;
    expect([1006, 1009]).toContain(closeCode);

    // 3. Per-socket sliding-window rate limit triggers RATE_LIMITED cleanly
    const wsFlood = new WebSocket(h.wsUrl, {
      headers: { Origin: 'http://localhost:5173', Cookie: cookie },
    });
    const floodProbe = new WsProbe(wsFlood);
    await floodProbe.waitFor((m) => m.type === 'auth:ok');

    const rateErrPromise = floodProbe.waitFor((m) => m.type === 'error' && m.code === 'RATE_LIMITED');
    for (let i = 0; i < 6; i += 1) {
      wsFlood.send(JSON.stringify({ type: 'peer:request', targetPeerId: 'PL-2345-6789' }));
    }
    const rateErr = await rateErrPromise;
    expect(rateErr).toMatchObject({ type: 'error', code: 'RATE_LIMITED' });
    wsFlood.close();

    // Server HTTP health remains responsive after abuse probes
    const health = await request(h.baseUrl).get('/health');
    expect(health.status).toBe(200);
  });

  it('handles 10 concurrent peer pairs negotiating signaling handshakes under load', async () => {
    const h = await bootHarness(200);
    const pairCount = 10;

    const pairs: Array<{
      probeA: WsProbe;
      probeB: WsProbe;
      peerIdA: string;
      peerIdB: string;
    }> = [];

    for (let idx = 0; idx < pairCount; idx += 1) {
      const rA = await request(h.baseUrl).post('/api/auth/register').send({
        email: `load-a-${idx}@example.com`,
        password: 'Password1234',
        displayName: `A-${idx}`,
      });
      const rB = await request(h.baseUrl).post('/api/auth/register').send({
        email: `load-b-${idx}@example.com`,
        password: 'Password1234',
        displayName: `B-${idx}`,
      });

      const probeA = new WsProbe(
        new WebSocket(h.wsUrl, {
          headers: { Origin: 'http://localhost:5173', Cookie: extractCookie(rA.headers['set-cookie']) },
        }),
      );
      const probeB = new WsProbe(
        new WebSocket(h.wsUrl, {
          headers: { Origin: 'http://localhost:5173', Cookie: extractCookie(rB.headers['set-cookie']) },
        }),
      );
      await Promise.all([
        probeA.waitFor((m) => m.type === 'auth:ok'),
        probeB.waitFor((m) => m.type === 'auth:ok'),
      ]);
      pairs.push({
        probeA,
        probeB,
        peerIdA: rA.body.user.peerProfile.peerId as string,
        peerIdB: rB.body.user.peerProfile.peerId as string,
      });
    }

    const start = performance.now();
    await Promise.all(
      pairs.map(async ({ probeA, probeB, peerIdB }) => {
        const incomingPromise = probeB.waitFor((m) => m.type === 'peer:request');
        probeA.ws.send(JSON.stringify({ type: 'peer:request', targetPeerId: peerIdB }));
        const incoming = (await incomingPromise) as Extract<ServerSignalingMessage, { type: 'peer:request' }>;

        const acceptedPromise = probeA.waitFor((m) => m.type === 'peer:accept');
        probeB.ws.send(JSON.stringify({ type: 'peer:accept', sessionId: incoming.sessionId }));
        await acceptedPromise;

        const offerPromise = probeB.waitFor((m) => m.type === 'rtc:offer');
        probeA.ws.send(
          JSON.stringify({
            type: 'rtc:offer',
            sessionId: incoming.sessionId,
            sdp: { type: 'offer', sdp: 'v=0 load-offer' },
          }),
        );
        await offerPromise;

        probeA.ws.close();
        probeB.ws.close();
      }),
    );
    const elapsedMs = performance.now() - start;
    expect(elapsedMs).toBeLessThan(2000);
  }, 20_000);
});
