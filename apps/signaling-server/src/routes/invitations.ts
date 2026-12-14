import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { createRateLimiter, createRequireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import {
  resolveEffectiveInvitationStatus,
  toInvitationDTO,
  type IdentityStore,
} from '../repositories/store.js';
import { generateOpaqueToken, sha256Hex } from '../utils/crypto.js';

const createInvitationSchema = z.object({
  targetPeerId: z
    .string()
    .trim()
    .regex(/^PL-[23456789A-HJ-NP-Z]{4}-[23456789A-HJ-NP-Z]{4}$/)
    .optional(),
});

const claimInvitationSchema = z.object({
  token: z.string().trim().min(16).max(256),
});

export function createInvitationsRouter(getStore: () => IdentityStore | null): Router {
  const router = Router();
  const requireAuth = createRequireAuth(getStore);
  const inviteRateLimit = createRateLimiter({ windowMs: 60_000, maxRequests: 30 });

  router.post('/', requireAuth, inviteRateLimit, async (req: AuthenticatedRequest, res) => {
    const store = getStore()!;
    const parsed = createInvitationSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid invitation parameters', details: parsed.error.flatten() });
      return;
    }

    let inviteeId: string | null = null;
    if (parsed.data.targetPeerId) {
      const targetUser = await store.findUserByPeerId(parsed.data.targetPeerId);
      if (!targetUser) {
        res.status(404).json({ error: 'Target Peer ID not found' });
        return;
      }
      if (targetUser.id === req.authUser!.id) {
        res.status(400).json({ error: 'Cannot create an invitation to yourself' });
        return;
      }
      inviteeId = targetUser.id;
    }

    const rawToken = generateOpaqueToken(24);
    const expiresAt = new Date(Date.now() + env.INVITE_TTL_MINUTES * 60 * 1000);
    const created = await store.createInvitation({
      requesterId: req.authUser!.id,
      inviteeId,
      tokenHash: sha256Hex(rawToken),
      expiresAt,
    });

    res.status(201).json({ invitation: toInvitationDTO(created, rawToken) });
  });

  router.get('/', requireAuth, async (req: AuthenticatedRequest, res) => {
    const store = getStore()!;
    const list = await store.listInvitationsForUser(req.authUser!.id);
    res.status(200).json({ invitations: list.map((item) => toInvitationDTO(item)) });
  });

  router.post('/:id/revoke', requireAuth, async (req: AuthenticatedRequest, res) => {
    const store = getStore()!;
    const invitationId = typeof req.params.id === 'string' ? req.params.id : undefined;
    if (!invitationId) {
      res.status(400).json({ error: 'Invitation ID required' });
      return;
    }

    const existing = await store.findInvitationById(invitationId);
    if (!existing) {
      res.status(404).json({ error: 'Invitation not found' });
      return;
    }
    if (existing.requesterId !== req.authUser!.id) {
      res.status(403).json({ error: 'Not authorized to revoke this invitation' });
      return;
    }
    if (resolveEffectiveInvitationStatus(existing) !== 'pending') {
      res.status(409).json({ error: 'Invitation is no longer active' });
      return;
    }

    const updated = await store.updateInvitationStatus(existing.id, 'revoked');
    res.status(200).json({ invitation: toInvitationDTO(updated) });
  });

  router.post('/claim', requireAuth, inviteRateLimit, async (req: AuthenticatedRequest, res) => {
    const store = getStore()!;
    const parsed = claimInvitationSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid invitation token format' });
      return;
    }

    const existing = await store.findInvitationByTokenHash(sha256Hex(parsed.data.token));
    if (!existing) {
      res.status(404).json({ error: 'Invitation not found or invalid' });
      return;
    }
    if (existing.requesterId === req.authUser!.id) {
      res.status(400).json({ error: 'Cannot accept your own invitation' });
      return;
    }
    if (existing.inviteeId && existing.inviteeId !== req.authUser!.id) {
      res.status(403).json({ error: 'This invitation was issued for a different peer' });
      return;
    }

    const effectiveStatus = resolveEffectiveInvitationStatus(existing);
    if (effectiveStatus === 'expired') {
      await store.updateInvitationStatus(existing.id, 'expired');
      res.status(410).json({ error: 'Invitation has expired' });
      return;
    }
    if (effectiveStatus !== 'pending') {
      res.status(409).json({ error: `Invitation has already been ${effectiveStatus}` });
      return;
    }

    const updated = await store.updateInvitationStatus(existing.id, 'accepted', req.authUser!.id);
    await store.upsertTrustedContactPair(existing.requesterId, req.authUser!.id);
    res.status(200).json({ invitation: toInvitationDTO(updated) });
  });

  return router;
}

export function createContactsRouter(getStore: () => IdentityStore | null): Router {
  const router = Router();
  const requireAuth = createRequireAuth(getStore);

  router.get('/', requireAuth, async (req: AuthenticatedRequest, res) => {
    const store = getStore()!;
    const contacts = await store.listContacts(req.authUser!.id);
    res.status(200).json({ contacts });
  });

  return router;
}
