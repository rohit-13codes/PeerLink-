import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import type { IdentityStore, StoredUserRecord } from '../repositories/store.js';
import { sha256Hex } from '../utils/crypto.js';

export interface AuthenticatedRequest extends Request {
  authUser?: StoredUserRecord;
  sessionId?: string;
}

export function createRequireAuth(getStore: () => IdentityStore | null) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    const store = getStore();
    if (!store) {
      res.status(503).json({ error: 'Database is not configured' });
      return;
    }

    const rawToken = req.cookies?.[env.SESSION_COOKIE_NAME] as string | undefined;
    if (!rawToken || typeof rawToken !== 'string') {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const active = await store.findActiveSessionByTokenHash(sha256Hex(rawToken), new Date());
    if (!active) {
      res.status(401).json({ error: 'Session invalid or expired' });
      return;
    }

    req.authUser = active.user;
    req.sessionId = active.session.id;
    next();
  };
}

export function requireAllowedOrigin(allowedOrigins: string[]) {
  const allowSet = new Set(allowedOrigins.map((origin) => origin.trim()));

  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }

    const origin = req.headers.origin;
    if (origin && !allowSet.has(origin)) {
      res.status(403).json({ error: 'Origin not allowed' });
      return;
    }
    next();
  };
}

export function createRateLimiter(opts: { windowMs: number; maxRequests: number }) {
  const buckets = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip || 'unknown';
    const now = Date.now();
    const cutoff = now - opts.windowMs;
    const recent = (buckets.get(key) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= opts.maxRequests) {
      res.status(429).json({ error: 'Too many requests; please try again shortly' });
      return;
    }
    recent.push(now);
    buckets.set(key, recent);
    next();
  };
}
