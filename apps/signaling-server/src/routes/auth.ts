import { Router, type Response } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { createRateLimiter, createRequireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { DuplicateEmailError, toUserDTO, type IdentityStore } from '../repositories/store.js';
import { generateOpaqueToken, hashPassword, sha256Hex, verifyPassword } from '../utils/crypto.js';

const registerSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(8).max(128),
  displayName: z.string().trim().min(2).max(80),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(128),
});

function setSessionCookie(res: Response, rawToken: string, expiresAt: Date): void {
  res.cookie(env.SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.NODE_ENV === 'production',
    expires: expiresAt,
    path: '/',
  });
}

export function createAuthRouter(
  getStore: () => IdentityStore | null,
  onSessionRevoked?: (sessionId: string) => void,
): Router {
  const router = Router();
  const requireAuth = createRequireAuth(getStore);
  const authRateLimit = createRateLimiter({ windowMs: 60_000, maxRequests: 30 });

  router.post('/register', authRateLimit, async (req, res) => {
    const store = getStore();
    if (!store) {
      res.status(503).json({ error: 'Database is not configured' });
      return;
    }

    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid registration details', details: parsed.error.flatten() });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    const passwordHash = await hashPassword(parsed.data.password);

    try {
      const user = await store.createUserWithPeerProfile({
        email,
        passwordHash,
        displayName: parsed.data.displayName,
      });

      const rawToken = generateOpaqueToken(32);
      const expiresAt = new Date(Date.now() + env.SESSION_TTL_HOURS * 60 * 60 * 1000);
      await store.createSession({
        userId: user.id,
        tokenHash: sha256Hex(rawToken),
        expiresAt,
      });

      setSessionCookie(res, rawToken, expiresAt);
      res.status(201).json({ user: toUserDTO(user) });
    } catch (error) {
      if (error instanceof DuplicateEmailError) {
        res.status(409).json({ error: 'An account with this email already exists' });
        return;
      }
      throw error;
    }
  });

  router.post('/login', authRateLimit, async (req, res) => {
    const store = getStore();
    if (!store) {
      res.status(503).json({ error: 'Database is not configured' });
      return;
    }

    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid login payload' });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    const user = await store.findUserByEmail(email);
    if (!user || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const rawToken = generateOpaqueToken(32);
    const expiresAt = new Date(Date.now() + env.SESSION_TTL_HOURS * 60 * 60 * 1000);
    await store.createSession({
      userId: user.id,
      tokenHash: sha256Hex(rawToken),
      expiresAt,
    });

    setSessionCookie(res, rawToken, expiresAt);
    res.status(200).json({ user: toUserDTO(user) });
  });

  router.post('/logout', requireAuth, async (req: AuthenticatedRequest, res) => {
    const store = getStore();
    if (store && req.sessionId) {
      await store.revokeSession(req.sessionId);
      onSessionRevoked?.(req.sessionId);
    }
    res.clearCookie(env.SESSION_COOKIE_NAME, {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.NODE_ENV === 'production',
      path: '/',
    });
    res.status(204).send();
  });

  router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.status(200).json({ user: toUserDTO(req.authUser!) });
  });

  return router;
}
