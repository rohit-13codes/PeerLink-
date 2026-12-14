import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';

describe('GET /health', () => {
  it('returns 200 OK with connected database status when DB succeeds', async () => {
    const app = createApp({
      checkDb: async () => ({ status: 'connected', latencyMs: 1.5 }),
    });

    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: 'ok',
      service: '@peerlink/signaling-server',
      database: {
        status: 'connected',
        latencyMs: 1.5,
      },
    });
    expect(typeof response.body.timestamp).toBe('string');
  });

  it('returns 200 OK with disconnected database status when DB is unreachable', async () => {
    const app = createApp({
      checkDb: async () => ({ status: 'disconnected', latencyMs: null }),
    });

    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.body.database).toEqual({
      status: 'disconnected',
      latencyMs: null,
    });
  });
});
