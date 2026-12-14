import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { InMemoryIdentityStore } from '../repositories/store.js';

describe('Phase 12 — Intelligence Proxy Routes & Graceful Fallback', () => {
  it('proxies summary, duration prediction, and anomaly detection when FastAPI responds', async () => {
    const store = new InMemoryIdentityStore();
    const mlFetch = vi.fn().mockImplementation(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/models')) {
        return new Response(
          JSON.stringify({
            duration_model: { model_version: 'v1.0.0', selected_algorithm: 'random_forest' },
            anomaly_model: { model_version: 'v1.0.0' },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/analytics/summary')) {
        return new Response(
          JSON.stringify({ available: true, summary: { transfer_count: 16, contains_synthetic: true } }),
          { status: 200 },
        );
      }
      if (url.endsWith('/predict/duration')) {
        return new Response(
          JSON.stringify({
            available: true,
            prediction_status: 'experimental_estimate',
            estimated_duration_seconds: 12.4,
            baseline_duration_seconds: 11.6,
            model_version: 'v1.0.0',
            algorithm: 'random_forest',
            beats_baseline: true,
            contains_synthetic_data: true,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/detect/anomaly')) {
        return new Response(
          JSON.stringify({
            is_unusual: true,
            severity: 'advisory',
            rule_triggered: true,
            isolation_forest_triggered: true,
            advisory_message: 'Significant throughput degradation detected — check connection stability.',
            model_version: 'v1.0.0',
            samples_evaluated: 3,
          }),
          { status: 200 },
        );
      }
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch;

    const app = createApp({ identityStore: store, mlFetch });
    const agent = request.agent(app);

    await agent.post('/api/auth/register').send({
      email: 'alice@example.com',
      password: 'Password1234',
      displayName: 'Alice',
    });

    const summaryRes = await agent.get('/api/intelligence/summary');
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.body.mlServiceAvailable).toBe(true);
    expect(summaryRes.body.durationModel.model_version).toBe('v1.0.0');

    const predRes = await agent.post('/api/intelligence/predict-duration').send({
      fileSizeBytes: 26_214_400,
      earlyThroughputBpsMean: 18_000_000,
      routeType: 'direct',
      browserFamily: 'chrome',
    });
    expect(predRes.status).toBe(200);
    expect(predRes.body.predictionStatus).toBe('experimental_estimate');
    expect(predRes.body.estimatedDurationSeconds).toBe(12.4);

    const anomRes = await agent.post('/api/intelligence/detect-anomaly').send({
      samples: [{ throughputBps: 3_000_000, rttMs: 180 }],
    });
    expect(anomRes.status).toBe(200);
    expect(anomRes.body.isUnusual).toBe(true);
    expect(anomRes.body.severity).toBe('advisory');
  });

  it('returns model_unavailable with mathematical baseline when FastAPI ML service is offline', async () => {
    const store = new InMemoryIdentityStore();
    const offlineFetch = vi.fn().mockRejectedValue(new Error('ECONNREFUSED')) as unknown as typeof fetch;
    const app = createApp({ identityStore: store, mlFetch: offlineFetch });
    const agent = request.agent(app);

    await agent.post('/api/auth/register').send({
      email: 'bob@example.com',
      password: 'Password1234',
      displayName: 'Bob',
    });

    const predRes = await agent.post('/api/intelligence/predict-duration').send({
      fileSizeBytes: 10_000_000,
      earlyThroughputBpsMean: 8_000_000,
      routeType: 'relay',
      browserFamily: 'edge',
    });
    expect(predRes.status).toBe(200);
    expect(predRes.body.available).toBe(false);
    expect(predRes.body.predictionStatus).toBe('model_unavailable');
    expect(predRes.body.baselineDurationSeconds).toBe(10);
  });
});
