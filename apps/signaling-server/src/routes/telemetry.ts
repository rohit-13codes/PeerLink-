import { Router } from 'express';
import { z } from 'zod';
import { createRateLimiter, createRequireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import type { IdentityStore } from '../repositories/store.js';

const scenarioEnum = z.enum([
  'same_wifi',
  'cross_network',
  'mobile_hotspot',
  'forced_relay',
  'throttled',
]);

const browserEnum = z.enum(['chrome', 'edge', 'firefox', 'other']);
const routeEnum = z.enum(['direct', 'relay', 'unknown']);
const statusEnum = z.enum(['completed', 'cancelled', 'failed', 'integrity_failed']);
const failureEnum = z.enum([
  'none',
  'rejected_by_receiver',
  'cancelled_by_user',
  'transport_interrupted',
  'integrity_mismatch',
  'turn_unavailable',
  'unknown',
]);

const createExperimentSchema = z
  .object({
    participantCode: z.string().trim().min(2).max(32),
    scenarioCode: scenarioEnum,
    browserFamily: browserEnum,
    browserVersionMajor: z.number().int().min(1).max(999).nullable().default(null),
    networkLabel: z.string().trim().max(64).nullable().default(null),
  })
  .strict();

const telemetrySampleSchema = z
  .object({
    sampledAt: z.string().datetime({ offset: true }),
    rttMs: z.number().min(0).max(120_000).nullable(),
    throughputBps: z.number().min(0).max(100_000_000_000).nullable(),
    bytesSent: z.number().int().min(0).nullable(),
    bytesReceived: z.number().int().min(0).nullable(),
    bufferedAmountBytes: z.number().int().min(0).nullable(),
    routeType: routeEnum,
  })
  .strict();

const submitTelemetrySchema = z
  .object({
    anonTransferId: z.string().uuid(),
    experimentId: z.string().uuid().nullable().default(null),
    fileSizeBytes: z.number().int().min(1).max(10_737_418_240),
    chunkSizeBytes: z.number().int().min(1024).max(262_144),
    durationSeconds: z.number().min(0).max(86_400),
    initialThroughputBps: z.number().min(0).nullable(),
    averageThroughputBps: z.number().min(0).nullable(),
    reconnectCount: z.number().int().min(0).max(1000),
    routeType: routeEnum,
    browserFamily: browserEnum,
    transferSuccess: z.boolean(),
    status: statusEnum,
    failureReason: failureEnum,
    startedAt: z.string().datetime({ offset: true }),
    endedAt: z.string().datetime({ offset: true }),
    samples: z.array(telemetrySampleSchema).max(3600),
  })
  .strict();

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function createTelemetryRouter(getStore: () => IdentityStore | null): Router {
  const router = Router();
  const requireAuth = createRequireAuth(getStore);
  const telemetryLimit = createRateLimiter({ windowMs: 60_000, maxRequests: 120 });

  router.post('/experiments', requireAuth, telemetryLimit, async (req: AuthenticatedRequest, res) => {
    const store = getStore()!;
    const parsed = createExperimentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid experiment payload', details: parsed.error.flatten() });
      return;
    }

    const experiment = await store.createExperimentSession(req.authUser!.id, parsed.data);
    res.status(201).json({ experiment });
  });

  router.patch('/experiments/:id/stop', requireAuth, async (req: AuthenticatedRequest, res) => {
    const store = getStore()!;
    const experimentId = typeof req.params.id === 'string' ? req.params.id : '';
    if (!experimentId) {
      res.status(400).json({ error: 'Experiment ID required' });
      return;
    }

    const experiment = await store.stopExperimentSession(req.authUser!.id, experimentId);
    if (!experiment) {
      res.status(404).json({ error: 'Experiment session not found' });
      return;
    }
    res.status(200).json({ experiment });
  });

  router.get('/experiments', requireAuth, async (req: AuthenticatedRequest, res) => {
    const store = getStore()!;
    const experiments = await store.listExperimentSessions(req.authUser!.id);
    res.status(200).json({ experiments });
  });

  router.post('/transfers', requireAuth, telemetryLimit, async (req: AuthenticatedRequest, res) => {
    const store = getStore()!;
    const parsed = submitTelemetrySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Telemetry payload failed strict allowlist validation' });
      return;
    }

    const consents = await store.getConsents(req.authUser!.id);
    const analyticsEnabled = consents.find((c) => c.purpose === 'product_analytics')?.enabled ?? false;
    const researchEnabled = consents.find((c) => c.purpose === 'research_study')?.enabled ?? false;

    if (!analyticsEnabled) {
      res.status(403).json({ error: 'Telemetry consent is disabled' });
      return;
    }
    if (parsed.data.experimentId && !researchEnabled) {
      res.status(403).json({ error: 'Research study consent is disabled' });
      return;
    }

    try {
      const record = await store.recordTransferTelemetry(req.authUser!.id, parsed.data);
      res.status(201).json({ transfer: record });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to record telemetry',
      });
    }
  });

  router.get('/export', requireAuth, async (req: AuthenticatedRequest, res) => {
    const store = getStore()!;
    const format = req.query.format === 'csv' ? 'csv' : 'json';
    const data = await store.exportAnonymizedTelemetry(req.authUser!.id);

    if (format === 'csv') {
      const headers = [
        'anon_transfer_id',
        'experiment_id',
        'scenario_code',
        'file_size_bytes',
        'chunk_size_bytes',
        'duration_seconds',
        'initial_throughput_bps',
        'average_throughput_bps',
        'reconnect_count',
        'route_type',
        'browser_family',
        'transfer_success',
        'status',
        'failure_reason',
        'started_at',
        'ended_at',
      ];
      const lines = [
        headers.join(','),
        ...data.transfers.map((t) =>
          [
            t.anonTransferId,
            t.experimentId,
            t.scenarioCode,
            t.fileSizeBytes,
            t.chunkSizeBytes,
            t.durationSeconds,
            t.initialThroughputBps,
            t.averageThroughputBps,
            t.reconnectCount,
            t.routeType,
            t.browserFamily,
            t.transferSuccess,
            t.status,
            t.failureReason,
            t.startedAt,
            t.endedAt,
          ]
            .map(csvCell)
            .join(','),
        ),
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.status(200).send(lines.join('\n'));
      return;
    }

    res.status(200).json(data);
  });

  return router;
}
