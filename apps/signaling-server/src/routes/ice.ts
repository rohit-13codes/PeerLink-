import { Router } from 'express';
import { env } from '../config/env.js';
import { createRateLimiter, createRequireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import type { IdentityStore } from '../repositories/store.js';
import { buildIceConfig, parseCsvUrls } from '../utils/turnCredentials.js';

export interface IceRouterConfig {
  stunUrls?: string[];
  turnUrls?: string[];
  turnSharedSecret?: string;
  ttlSeconds?: number;
}

export function createIceRouter(
  getStore: () => IdentityStore | null,
  configOverride?: IceRouterConfig,
): Router {
  const router = Router();
  const requireAuth = createRequireAuth(getStore);
  const iceRateLimit = createRateLimiter({ windowMs: 60_000, maxRequests: 60 });

  router.get('/', requireAuth, iceRateLimit, (req: AuthenticatedRequest, res) => {
    const stunUrls = configOverride?.stunUrls ?? parseCsvUrls(env.STUN_URLS);
    const turnUrls = configOverride?.turnUrls ?? parseCsvUrls(env.TURN_URLS);
    const turnSharedSecret = configOverride?.turnSharedSecret ?? env.TURN_SHARED_SECRET;
    const ttlSeconds = configOverride?.ttlSeconds ?? env.TURN_CREDENTIAL_TTL_SECONDS;

    const iceConfig = buildIceConfig({
      peerId: req.authUser!.peerProfile.peerId,
      stunUrls,
      turnUrls,
      turnSharedSecret,
      ttlSeconds,
    });

    res.status(200).json(iceConfig);
  });

  return router;
}
