import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { InMemoryIdentityStore } from '../repositories/store.js';

const BASE_SUBMISSION = {
  anonTransferId: '550e8400-e29b-41d4-a716-446655440123',
  experimentId: null,
  fileSizeBytes: 10_485_760,
  chunkSizeBytes: 32_768,
  durationSeconds: 4.2,
  initialThroughputBps: 18_500_000,
  averageThroughputBps: 19_972_876,
  reconnectCount: 0,
  routeType: 'direct',
  browserFamily: 'chrome',
  transferSuccess: true,
  status: 'completed',
  failureReason: 'none',
  startedAt: '2026-12-14T10:00:00.000Z',
  endedAt: '2026-12-14T10:00:04.200Z',
  samples: [
    {
      sampledAt: '2026-12-14T10:00:01.000Z',
      rttMs: null,
      throughputBps: 18_500_000,
      bytesSent: null,
      bytesReceived: null,
      bufferedAmountBytes: 0,
      routeType: 'direct',
    },
  ],
};

describe('Phase 9 — Consent-Gated Telemetry, Allowlist & Anonymized Export', () => {
  it('blocks telemetry when consent is disabled and rejects prohibited fields', async () => {
    const store = new InMemoryIdentityStore();
    const app = createApp({ identityStore: store });
    const agent = request.agent(app);

    await agent.post('/api/auth/register').send({
      email: 'alice@example.com',
      password: 'Password1234',
      displayName: 'Alice',
    });

    // E2E-10: Consent disabled -> 403 and zero records stored
    const disabledRes = await agent.post('/api/telemetry/transfers').send(BASE_SUBMISSION);
    expect(disabledRes.status).toBe(403);

    const exportEmpty = await agent.get('/api/telemetry/export');
    expect(exportEmpty.status).toBe(200);
    expect(exportEmpty.body.transfers).toHaveLength(0);

    // Enable product_analytics consent
    await agent.put('/api/privacy/consent').send({
      purpose: 'product_analytics',
      enabled: true,
    });

    // Prohibited fields (fileName / ipAddress / message) rejected with 400
    const prohibitedRes = await agent.post('/api/telemetry/transfers').send({
      ...BASE_SUBMISSION,
      fileName: 'secret-doc.pdf',
      ipAddress: '192.168.1.10',
    });
    expect(prohibitedRes.status).toBe(400);
  });

  it('persists anonymized telemetry with nullable browser stats, experiment links, and CSV/JSON export', async () => {
    const store = new InMemoryIdentityStore();
    const app = createApp({ identityStore: store });
    const agent = request.agent(app);

    await agent.post('/api/auth/register').send({
      email: 'bob@example.com',
      password: 'Password1234',
      displayName: 'Bob',
    });

    await agent.put('/api/privacy/consent').send({ purpose: 'product_analytics', enabled: true });

    const expRes = await agent.post('/api/telemetry/experiments').send({
      participantCode: 'P-01',
      scenarioCode: 'same_wifi',
      browserFamily: 'chrome',
      browserVersionMajor: 132,
      networkLabel: 'Home-WiFi-5GHz',
    });
    expect(expRes.status).toBe(201);
    const experimentId = expRes.body.experiment.id as string;

    // Experiment-linked telemetry requires research_study consent
    const missingResearchRes = await agent.post('/api/telemetry/transfers').send({
      ...BASE_SUBMISSION,
      experimentId,
    });
    expect(missingResearchRes.status).toBe(403);

    await agent.put('/api/privacy/consent').send({ purpose: 'research_study', enabled: true });

    const okRes = await agent.post('/api/telemetry/transfers').send({
      ...BASE_SUBMISSION,
      experimentId,
    });
    expect(okRes.status).toBe(201);
    expect(okRes.body.transfer.scenarioCode).toBe('same_wifi');

    const stopRes = await agent.patch(`/api/telemetry/experiments/${experimentId}/stop`);
    expect(stopRes.status).toBe(200);
    expect(stopRes.body.experiment.endedAt).toBeTruthy();

    const jsonExport = await agent.get('/api/telemetry/export?format=json');
    expect(jsonExport.status).toBe(200);
    expect(jsonExport.body.transfers).toHaveLength(1);
    expect(jsonExport.body.samples[0].rttMs).toBeNull();
    expect(jsonExport.body.samples[0].bytesSent).toBeNull();
    expect(JSON.stringify(jsonExport.body)).not.toContain('bob@example.com');

    const csvExport = await agent.get('/api/telemetry/export?format=csv');
    expect(csvExport.status).toBe(200);
    expect(csvExport.text).toContain('anon_transfer_id,experiment_id,scenario_code');
    expect(csvExport.text).toContain('same_wifi');
  });
});
