import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { createRequireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import type { IdentityStore } from '../repositories/store.js';

const updateConsentSchema = z.object({
  purpose: z.enum(['product_analytics', 'research_study']),
  enabled: z.boolean(),
  policyVersion: z.string().trim().min(1).max(20).default('2026-12-14'),
});

export function createPrivacyRouter(
  getStore: () => IdentityStore | null,
  onSessionRevoked?: (sessionId: string) => void,
): Router {
  const router = Router();
  const requireAuth = createRequireAuth(getStore);

  router.get('/consent', requireAuth, async (req: AuthenticatedRequest, res) => {
    const store = getStore()!;
    const consents = await store.getConsents(req.authUser!.id);
    res.status(200).json({ consents });
  });

  router.put('/consent', requireAuth, async (req: AuthenticatedRequest, res) => {
    const store = getStore()!;
    const parsed = updateConsentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid consent payload', details: parsed.error.flatten() });
      return;
    }

    const consent = await store.upsertConsent(
      req.authUser!.id,
      parsed.data.purpose,
      parsed.data.enabled,
      parsed.data.policyVersion,
    );
    res.status(200).json({ consent });
  });

  router.delete('/account', requireAuth, async (req: AuthenticatedRequest, res) => {
    const store = getStore()!;
    const userId = req.authUser!.id;
    const activeSessions = await store.listActiveSessionIdsForUser(userId);
    for (const sessionId of activeSessions) {
      onSessionRevoked?.(sessionId);
    }

    await store.deleteUserAccount(userId);
    res.clearCookie(env.SESSION_COOKIE_NAME, {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.NODE_ENV === 'production',
      path: '/',
    });
    res.status(204).send();
  });

  return router;
}
