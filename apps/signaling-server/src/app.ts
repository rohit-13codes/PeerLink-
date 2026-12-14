import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import type { DatabaseHealthStatus, HealthResponse } from '@peerlink/shared-types';
import { env } from './config/env.js';
import { checkDatabaseHealth, getPrismaClient } from './db/prisma.js';
import { requireAllowedOrigin } from './middleware/auth.js';
import { PrismaIdentityStore, type IdentityStore } from './repositories/store.js';
import { createAuthRouter } from './routes/auth.js';
import { createIceRouter, type IceRouterConfig } from './routes/ice.js';
import { createIntelligenceRouter, type FetchLike } from './routes/intelligence.js';
import { createContactsRouter, createInvitationsRouter } from './routes/invitations.js';
import { createPrivacyRouter } from './routes/privacy.js';
import { createProfileRouter } from './routes/profile.js';
import { createTelemetryRouter } from './routes/telemetry.js';
import { redactSensitiveText } from './utils/redact.js';

export interface AppDependencies {
  checkDb?: () => Promise<{ status: DatabaseHealthStatus; latencyMs: number | null }>;
  identityStore?: IdentityStore | null;
  onSessionRevoked?: (sessionId: string) => void;
  iceConfig?: IceRouterConfig;
  mlFetch?: FetchLike;
}

export function createApp(deps: AppDependencies = {}): Express {
  const app = express();
  const checkDb = deps.checkDb ?? checkDatabaseHealth;
  const allowedOrigins = env.CORS_ORIGIN.split(',').map((origin) => origin.trim());

  let cachedPrismaStore: IdentityStore | null = null;
  const getStore = (): IdentityStore | null => {
    if (deps.identityStore !== undefined) {
      return deps.identityStore;
    }
    if (!env.DATABASE_URL) {
      return null;
    }
    if (!cachedPrismaStore) {
      cachedPrismaStore = new PrismaIdentityStore(getPrismaClient());
    }
    return cachedPrismaStore;
  };

  app.disable('x-powered-by');
  if (env.NODE_ENV === 'production') {
    app.set('trust proxy', 1);
  }
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          connectSrc: ["'self'", ...allowedOrigins, 'ws:', 'wss:'],
          imgSrc: ["'self'", 'data:'],
        },
      },
    }),
  );
  app.use(
    cors({
      origin: allowedOrigins,
      credentials: true,
    }),
  );
  app.use(cookieParser());
  app.use(express.json({ limit: '64kb' }));
  app.use(requireAllowedOrigin(allowedOrigins));

  app.get('/health', async (_req, res) => {
    const db = await checkDb();
    const payload: HealthResponse = {
      status: 'ok',
      service: '@peerlink/signaling-server',
      version: '0.1.0',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      database: db,
    };

    res.status(200).json(payload);
  });

  app.use('/api/auth', createAuthRouter(getStore, deps.onSessionRevoked));
  app.use('/api/profile', createProfileRouter(getStore));
  app.use('/api/invitations', createInvitationsRouter(getStore));
  app.use('/api/contacts', createContactsRouter(getStore));
  app.use('/api/ice-config', createIceRouter(getStore, deps.iceConfig));
  app.use('/api/privacy', createPrivacyRouter(getStore, deps.onSessionRevoked));
  app.use('/api/telemetry', createTelemetryRouter(getStore));
  app.use('/api/intelligence', createIntelligenceRouter(getStore, { fetchFn: deps.mlFetch }));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    void _next;
    const rawMsg = err instanceof Error ? err.message : 'unknown';
    console.error('[peerlink-api] unhandled error:', redactSensitiveText(rawMsg));
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
