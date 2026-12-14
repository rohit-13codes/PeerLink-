import { Router } from 'express';
import { z } from 'zod';
import { createRequireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { toUserDTO, type IdentityStore } from '../repositories/store.js';
import { computeKeyFingerprint } from '../utils/crypto.js';

const updateProfileSchema = z.object({
  displayName: z.string().trim().min(2).max(80),
});

const registerPublicKeySchema = z.object({
  publicKey: z
    .string()
    .trim()
    .min(32)
    .max(4096)
    .regex(/^[A-Za-z0-9+/=]+$/, 'Public key must be valid base64 SPKI'),
});

export function createProfileRouter(getStore: () => IdentityStore | null): Router {
  const router = Router();
  const requireAuth = createRequireAuth(getStore);

  router.patch('/', requireAuth, async (req: AuthenticatedRequest, res) => {
    const store = getStore()!;
    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid profile data', details: parsed.error.flatten() });
      return;
    }

    const updated = await store.updateDisplayName(req.authUser!.id, parsed.data.displayName);
    res.status(200).json({ user: toUserDTO(updated) });
  });

  router.put('/public-key', requireAuth, async (req: AuthenticatedRequest, res) => {
    const store = getStore()!;
    const parsed = registerPublicKeySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid public key payload', details: parsed.error.flatten() });
      return;
    }

    const fingerprint = computeKeyFingerprint(parsed.data.publicKey);
    const updated = await store.updatePublicKey(
      req.authUser!.id,
      parsed.data.publicKey,
      fingerprint,
    );
    res.status(200).json({ user: toUserDTO(updated) });
  });

  return router;
}
