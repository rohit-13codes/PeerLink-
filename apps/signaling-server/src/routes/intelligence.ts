import { Router } from 'express';
import type {
  AnomalyDetectionResponse,
  DurationPredictionResponse,
  IntelligenceSummaryResponse,
} from '@peerlink/shared-types';
import { z } from 'zod';
import { env } from '../config/env.js';
import { createRequireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import type { IdentityStore } from '../repositories/store.js';

const predictSchema = z
  .object({
    fileSizeBytes: z.number().int().min(1).max(10_737_418_240),
    chunkSizeBytes: z.number().int().min(1024).max(262_144).default(32_768),
    earlyThroughputBpsMean: z.number().min(0).nullable().optional(),
    earlyThroughputTrendBpsPerSec: z.number().nullable().optional(),
    earlyRttMsMean: z.number().min(0).max(120_000).nullable().optional(),
    routeType: z.enum(['direct', 'relay', 'unknown']).default('direct'),
    browserFamily: z.enum(['chrome', 'edge', 'firefox', 'other']).default('chrome'),
  })
  .strict();

const anomalySchema = z
  .object({
    samples: z
      .array(
        z
          .object({
            throughputBps: z.number().min(0).nullable(),
            rttMs: z.number().min(0).max(120_000).nullable().optional(),
            bufferedAmountBytes: z.number().int().min(0).nullable().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(1000),
  })
  .strict();

export type FetchLike = typeof fetch;

async function fetchJsonWithTimeout<T>(
  fetchFn: FetchLike,
  url: string,
  init?: RequestInit,
  timeoutMs = 2500,
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, { ...init, signal: controller.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function createIntelligenceRouter(
  getStore: () => IdentityStore | null,
  deps: { mlServiceUrl?: string; fetchFn?: FetchLike } = {},
): Router {
  const router = Router();
  const requireAuth = createRequireAuth(getStore);
  const baseUrl = (deps.mlServiceUrl ?? env.ML_SERVICE_URL).replace(/\/+$/, '');
  const fetchFn = deps.fetchFn ?? fetch;

  router.get('/summary', requireAuth, async (req: AuthenticatedRequest, res) => {
    const store = getStore()!;
    const [consents, exported, modelsRes, summaryRes] = await Promise.all([
      store.getConsents(req.authUser!.id),
      store.exportAnonymizedTelemetry(req.authUser!.id),
      fetchJsonWithTimeout<{
        duration_model: Record<string, unknown> | null;
        anomaly_model: Record<string, unknown> | null;
      }>(fetchFn, `${baseUrl}/models`),
      fetchJsonWithTimeout<{
        available: boolean;
        summary: Record<string, unknown> | null;
      }>(fetchFn, `${baseUrl}/analytics/summary`),
    ]);

    const analyticsConsentEnabled =
      consents.find((c) => c.purpose === 'product_analytics')?.enabled ?? false;

    const payload: IntelligenceSummaryResponse = {
      mlServiceAvailable: modelsRes !== null || summaryRes !== null,
      analyticsConsentEnabled,
      userTransfers: exported.transfers,
      durationModel: modelsRes?.duration_model ?? null,
      anomalyModel: modelsRes?.anomaly_model ?? null,
      benchmarkSummary: summaryRes?.summary ?? null,
    };

    res.status(200).json(payload);
  });

  router.post('/predict-duration', requireAuth, async (req, res) => {
    const parsed = predictSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid duration prediction payload' });
      return;
    }

    const d = parsed.data;
    const mlRes = await fetchJsonWithTimeout<{
      available: boolean;
      prediction_status: 'experimental_estimate' | 'low_confidence' | 'model_unavailable';
      estimated_duration_seconds: number;
      baseline_duration_seconds: number;
      model_version: string | null;
      algorithm: string;
      beats_baseline?: boolean;
      contains_synthetic_data?: boolean;
    }>(fetchFn, `${baseUrl}/predict/duration`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        file_size_bytes: d.fileSizeBytes,
        chunk_size_bytes: d.chunkSizeBytes,
        early_throughput_bps_mean: d.earlyThroughputBpsMean ?? null,
        early_throughput_trend_bps_per_sec: d.earlyThroughputTrendBpsPerSec ?? 0,
        early_rtt_ms_mean: d.earlyRttMsMean ?? null,
        route_type: d.routeType,
        browser_family: d.browserFamily,
      }),
    });

    if (!mlRes) {
      const effectiveTp =
        d.earlyThroughputBpsMean && d.earlyThroughputBpsMean > 0
          ? d.earlyThroughputBpsMean
          : 10_000_000;
      const baseline = Math.round(((d.fileSizeBytes * 8) / effectiveTp) * 1000) / 1000;
      const fallback: DurationPredictionResponse = {
        available: false,
        predictionStatus: 'model_unavailable',
        estimatedDurationSeconds: baseline,
        baselineDurationSeconds: baseline,
        modelVersion: null,
        algorithm: 'math_baseline_only',
        beatsBaseline: false,
        containsSyntheticData: false,
      };
      res.status(200).json(fallback);
      return;
    }

    const response: DurationPredictionResponse = {
      available: mlRes.available,
      predictionStatus: mlRes.prediction_status,
      estimatedDurationSeconds: mlRes.estimated_duration_seconds,
      baselineDurationSeconds: mlRes.baseline_duration_seconds,
      modelVersion: mlRes.model_version,
      algorithm: mlRes.algorithm,
      beatsBaseline: Boolean(mlRes.beats_baseline),
      containsSyntheticData: Boolean(mlRes.contains_synthetic_data),
    };
    res.status(200).json(response);
  });

  router.post('/detect-anomaly', requireAuth, async (req, res) => {
    const parsed = anomalySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid anomaly detection payload' });
      return;
    }

    const mlRes = await fetchJsonWithTimeout<{
      is_unusual: boolean;
      severity: 'normal' | 'advisory';
      rule_triggered: boolean;
      isolation_forest_triggered: boolean;
      advisory_message: string;
      model_version: string | null;
      samples_evaluated: number;
    }>(fetchFn, `${baseUrl}/detect/anomaly`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        samples: parsed.data.samples.map((s) => ({
          throughput_bps: s.throughputBps,
          rtt_ms: s.rttMs ?? null,
          buffered_amount_bytes: s.bufferedAmountBytes ?? null,
        })),
      }),
    });

    if (!mlRes) {
      const fallback: AnomalyDetectionResponse = {
        isUnusual: false,
        severity: 'normal',
        ruleTriggered: false,
        isolationForestTriggered: false,
        advisoryMessage: 'ML anomaly service unavailable — unable to evaluate intervals.',
        modelVersion: null,
        samplesEvaluated: parsed.data.samples.length,
      };
      res.status(200).json(fallback);
      return;
    }

    const response: AnomalyDetectionResponse = {
      isUnusual: mlRes.is_unusual,
      severity: mlRes.severity,
      ruleTriggered: mlRes.rule_triggered,
      isolationForestTriggered: mlRes.isolation_forest_triggered,
      advisoryMessage: mlRes.advisory_message,
      modelVersion: mlRes.model_version,
      samplesEvaluated: mlRes.samples_evaluated,
    };
    res.status(200).json(response);
  });

  return router;
}
