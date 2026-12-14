import { createHmac } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { InMemoryIdentityStore } from '../repositories/store.js';

describe('Phase 7 — /api/ice-config & Short-Lived HMAC TURN Credentials', () => {
  it('requires authentication and returns STUN-only when TURN is unconfigured', async () => {
    const store = new InMemoryIdentityStore();
    const app = createApp({
      identityStore: store,
      iceConfig: {
        stunUrls: ['stun:stun.l.google.com:19302'],
        turnUrls: [],
        turnSharedSecret: undefined,
        ttlSeconds: 300,
      },
    });

    const unauth = await request(app).get('/api/ice-config');
    expect(unauth.status).toBe(401);

    const agent = request.agent(app);
    await agent.post('/api/auth/register').send({
      email: 'alice@example.com',
      password: 'Password1234',
      displayName: 'Alice',
    });

    const res = await agent.get('/api/ice-config');
    expect(res.status).toBe(200);
    expect(res.body.turnEnabled).toBe(false);
    expect(res.body.expiresAt).toBeNull();
    expect(res.body.iceServers).toEqual([{ urls: 'stun:stun.l.google.com:19302' }]);
  });

  it('mints short-lived HMAC-SHA1 TURN credentials scoped to Peer ID without exposing the secret', async () => {
    const store = new InMemoryIdentityStore();
    const secret = 'super-secret-coturn-key-do-not-leak';
    const app = createApp({
      identityStore: store,
      iceConfig: {
        stunUrls: ['stun:stun.l.google.com:19302'],
        turnUrls: ['turn:turn.example.com:3478?transport=udp'],
        turnSharedSecret: secret,
        ttlSeconds: 300,
      },
    });

    const agent = request.agent(app);
    const reg = await agent.post('/api/auth/register').send({
      email: 'bob@example.com',
      password: 'Password1234',
      displayName: 'Bob',
    });
    const peerId = reg.body.user.peerProfile.peerId as string;

    const res = await agent.get('/api/ice-config');
    expect(res.status).toBe(200);
    expect(res.body.turnEnabled).toBe(true);
    expect(res.body.ttlSeconds).toBe(300);
    expect(typeof res.body.expiresAt).toBe('string');
    expect(JSON.stringify(res.body)).not.toContain(secret);

    const turnEntry = res.body.iceServers[1] as {
      urls: string;
      username: string;
      credential: string;
    };
    expect(turnEntry.urls).toBe('turn:turn.example.com:3478?transport=udp');
    expect(turnEntry.username.endsWith(`:${peerId}`)).toBe(true);

    const expectedCredential = createHmac('sha1', secret)
      .update(turnEntry.username)
      .digest('base64');
    expect(turnEntry.credential).toBe(expectedCredential);
  });
});
