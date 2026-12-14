import type { Server as HttpServer, IncomingMessage } from 'node:http';
import { randomUUID } from 'node:crypto';
import type {
  PeerSummaryDTO,
  ServerSignalingMessage,
  SignalingSessionStatus,
} from '@peerlink/shared-types';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import { env } from '../config/env.js';
import type { IdentityStore, StoredUserRecord } from '../repositories/store.js';
import { sha256Hex } from '../utils/crypto.js';

const PEER_ID_REGEX = /^PL-[23456789A-HJ-NP-Z]{4}-[23456789A-HJ-NP-Z]{4}$/;

const clientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('auth'),
    token: z.string().min(16).max(256).optional(),
  }),
  z.object({
    type: z.literal('peer:request'),
    targetPeerId: z.string().trim().regex(PEER_ID_REGEX),
    invitationToken: z.string().min(16).max(256).optional(),
  }),
  z.object({
    type: z.literal('peer:accept'),
    sessionId: z.string().uuid(),
  }),
  z.object({
    type: z.literal('peer:reject'),
    sessionId: z.string().uuid(),
    reason: z.string().max(120).optional(),
  }),
  z.object({
    type: z.literal('rtc:offer'),
    sessionId: z.string().uuid(),
    sdp: z.object({
      type: z.literal('offer'),
      sdp: z.string().min(1).max(32_768),
    }),
  }),
  z.object({
    type: z.literal('rtc:answer'),
    sessionId: z.string().uuid(),
    sdp: z.object({
      type: z.literal('answer'),
      sdp: z.string().min(1).max(32_768),
    }),
  }),
  z.object({
    type: z.literal('rtc:ice'),
    sessionId: z.string().uuid(),
    candidate: z.object({
      candidate: z.string().max(4096),
      sdpMid: z.string().max(128).nullable().optional(),
      sdpMLineIndex: z.number().int().min(0).max(64).nullable().optional(),
      usernameFragment: z.string().max(256).nullable().optional(),
    }),
  }),
  z.object({
    type: z.literal('peer:close'),
    sessionId: z.string().uuid(),
    reason: z.string().max(120).optional(),
  }),
]);

interface SocketContext {
  ws: WebSocket;
  user: StoredUserRecord | null;
  authSessionId: string | null;
  isAlive: boolean;
  timestamps: number[];
  authTimer?: ReturnType<typeof setTimeout>;
}

interface ActivePeerSession {
  id: string;
  requesterUserId: string;
  requesterPeerId: string;
  targetUserId: string;
  targetPeerId: string;
  status: SignalingSessionStatus;
}

export interface SignalingServerOptions {
  getStore: () => IdentityStore | null;
  allowedOrigins: string[];
  sessionCookieName?: string;
  authTimeoutMs?: number;
  heartbeatIntervalMs?: number;
  rateLimitMaxMessages?: number;
  rateLimitWindowMs?: number;
}

export interface SignalingController {
  wss: WebSocketServer;
  disconnectAuthSession: (authSessionId: string) => void;
  close: () => Promise<void>;
}

function parseCookies(headerValue: string | undefined): Record<string, string> {
  if (!headerValue) return {};
  const result: Record<string, string> = {};
  for (const part of headerValue.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

function toPeerSummary(user: StoredUserRecord): PeerSummaryDTO {
  return {
    peerId: user.peerProfile.peerId,
    displayName: user.displayName,
    publicKey: user.peerProfile.publicKey,
    keyFingerprint: user.peerProfile.keyFingerprint,
  };
}

function sendJson(ws: WebSocket, message: ServerSignalingMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
}

export function attachSignalingServer(
  httpServer: HttpServer,
  options: SignalingServerOptions,
): SignalingController {
  const allowSet = new Set(options.allowedOrigins.map((o) => o.trim()));
  const cookieName = options.sessionCookieName ?? env.SESSION_COOKIE_NAME;
  const authTimeoutMs = options.authTimeoutMs ?? 5000;
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 30_000;
  const rateMax = options.rateLimitMaxMessages ?? 60;
  const rateWindowMs = options.rateLimitWindowMs ?? 10_000;

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 64 * 1024,
  });

  const contexts = new Set<SocketContext>();
  const socketsByPeerId = new Map<string, Set<SocketContext>>();
  const peerSessions = new Map<string, ActivePeerSession>();

  const broadcastPresence = (peerId: string, online: boolean, exclude?: SocketContext) => {
    const msg: ServerSignalingMessage = {
      type: 'presence:update',
      peerId,
      online,
      timestamp: new Date().toISOString(),
    };
    for (const ctx of contexts) {
      if (ctx.user && ctx !== exclude) {
        sendJson(ctx.ws, msg);
      }
    }
  };

  const sendToPeer = (peerId: string, msg: ServerSignalingMessage) => {
    const targets = socketsByPeerId.get(peerId);
    if (!targets) return;
    for (const ctx of targets) {
      sendJson(ctx.ws, msg);
    }
  };

  const cleanupPeerSessionsForPeer = async (peerId: string) => {
    const store = options.getStore();
    for (const [sessionId, session] of peerSessions.entries()) {
      if (
        (session.requesterPeerId === peerId || session.targetPeerId === peerId) &&
        (session.status === 'pending' || session.status === 'active')
      ) {
        session.status = 'ended';
        peerSessions.delete(sessionId);
        if (store) {
          await store.updatePeerSessionStatus(sessionId, 'ended').catch(() => undefined);
        }
        const otherPeerId =
          session.requesterPeerId === peerId ? session.targetPeerId : session.requesterPeerId;
        sendToPeer(otherPeerId, {
          type: 'peer:close',
          sessionId,
          byPeerId: peerId,
          reason: 'peer_disconnected',
        });
      }
    }
  };

  const bindAuthenticatedContext = (
    ctx: SocketContext,
    user: StoredUserRecord,
    authSessionId: string,
  ) => {
    if (ctx.authTimer) {
      clearTimeout(ctx.authTimer);
      ctx.authTimer = undefined;
    }

    const alreadyBound = ctx.user !== null;
    ctx.user = user;
    ctx.authSessionId = authSessionId;

    const peerId = user.peerProfile.peerId;
    let peerSet = socketsByPeerId.get(peerId);
    const wasOffline = !peerSet || peerSet.size === 0;
    if (!peerSet) {
      peerSet = new Set();
      socketsByPeerId.set(peerId, peerSet);
    }
    peerSet.add(ctx);

    const onlinePeerIds = Array.from(socketsByPeerId.keys()).filter((id) => id !== peerId);
    sendJson(ctx.ws, {
      type: 'auth:ok',
      peerId,
      onlinePeerIds,
    });

    if (wasOffline && !alreadyBound) {
      broadcastPresence(peerId, true, ctx);
    }
  };

  const checkRateLimit = (ctx: SocketContext): boolean => {
    const now = Date.now();
    const cutoff = now - rateWindowMs;
    ctx.timestamps = ctx.timestamps.filter((t) => t > cutoff);
    if (ctx.timestamps.length >= rateMax) {
      return false;
    }
    ctx.timestamps.push(now);
    return true;
  };

  const handleMessage = async (ctx: SocketContext, rawText: string) => {
    if (!checkRateLimit(ctx)) {
      sendJson(ctx.ws, {
        type: 'error',
        code: 'RATE_LIMITED',
        message: 'Too many signaling messages',
      });
      return;
    }

    let json: unknown;
    try {
      json = JSON.parse(rawText);
    } catch {
      sendJson(ctx.ws, {
        type: 'error',
        code: 'INVALID_JSON',
        message: 'Signaling payload must be valid JSON',
      });
      return;
    }

    const parsed = clientMessageSchema.safeParse(json);
    if (!parsed.success) {
      sendJson(ctx.ws, {
        type: 'error',
        code: 'INVALID_SCHEMA',
        message: 'Signaling message failed schema validation',
      });
      return;
    }

    const msg = parsed.data;
    const store = options.getStore();
    if (!store) {
      sendJson(ctx.ws, {
        type: 'error',
        code: 'SERVICE_UNAVAILABLE',
        message: 'Database store is not configured',
      });
      return;
    }

    if (msg.type === 'auth') {
      if (ctx.user) {
        sendJson(ctx.ws, {
          type: 'auth:ok',
          peerId: ctx.user.peerProfile.peerId,
          onlinePeerIds: Array.from(socketsByPeerId.keys()).filter(
            (id) => id !== ctx.user!.peerProfile.peerId,
          ),
        });
        return;
      }
      if (!msg.token) {
        sendJson(ctx.ws, {
          type: 'error',
          code: 'UNAUTHORIZED',
          message: 'Valid session required',
        });
        ctx.ws.close(4001, 'Unauthorized');
        return;
      }
      const active = await store.findActiveSessionByTokenHash(sha256Hex(msg.token), new Date());
      if (!active) {
        sendJson(ctx.ws, {
          type: 'error',
          code: 'UNAUTHORIZED',
          message: 'Session invalid or expired',
        });
        ctx.ws.close(4001, 'Unauthorized');
        return;
      }
      bindAuthenticatedContext(ctx, active.user, active.session.id);
      return;
    }

    // All other signaling events require an authenticated socket
    if (!ctx.user || !ctx.authSessionId) {
      sendJson(ctx.ws, {
        type: 'error',
        code: 'UNAUTHORIZED',
        message: 'Authenticate before sending signaling events',
      });
      ctx.ws.close(4001, 'Unauthorized');
      return;
    }

    // Re-verify active session is not revoked or expired and refresh user profile (e.g. newly registered/rotated public key)
    const stillActive = await store.findUserById(ctx.user.id);
    if (!stillActive) {
      ctx.ws.close(4001, 'Unauthorized');
      return;
    }
    ctx.user = stillActive;

    const senderPeerId = ctx.user.peerProfile.peerId;

    if (msg.type === 'peer:request') {
      if (msg.targetPeerId === senderPeerId) {
        sendJson(ctx.ws, {
          type: 'error',
          code: 'INVALID_TARGET',
          message: 'Cannot connect to yourself',
        });
        return;
      }

      const targetUser = await store.findUserByPeerId(msg.targetPeerId);
      if (!targetUser) {
        sendJson(ctx.ws, {
          type: 'error',
          code: 'PEER_NOT_FOUND',
          message: 'Target Peer ID not found',
        });
        return;
      }

      const targetSockets = socketsByPeerId.get(msg.targetPeerId);
      if (!targetSockets || targetSockets.size === 0) {
        sendJson(ctx.ws, {
          type: 'error',
          code: 'PEER_OFFLINE',
          message: 'Target peer is currently offline',
        });
        return;
      }

      const sessionId = randomUUID();
      await store.createPeerSession({
        id: sessionId,
        peerAId: ctx.user.id,
        peerBId: targetUser.id,
      });

      const session: ActivePeerSession = {
        id: sessionId,
        requesterUserId: ctx.user.id,
        requesterPeerId: senderPeerId,
        targetUserId: targetUser.id,
        targetPeerId: msg.targetPeerId,
        status: 'pending',
      };
      peerSessions.set(sessionId, session);

      sendJson(ctx.ws, {
        type: 'peer:requested',
        sessionId,
        target: toPeerSummary(targetUser),
      });
      sendToPeer(msg.targetPeerId, {
        type: 'peer:request',
        sessionId,
        from: toPeerSummary(ctx.user),
      });
      return;
    }

    const session = peerSessions.get(msg.sessionId);
    if (!session) {
      sendJson(ctx.ws, {
        type: 'error',
        code: 'SESSION_NOT_FOUND',
        message: 'Signaling session not found or closed',
      });
      return;
    }

    if (msg.type === 'peer:accept' || msg.type === 'peer:reject') {
      if (session.targetPeerId !== senderPeerId) {
        sendJson(ctx.ws, {
          type: 'error',
          code: 'FORBIDDEN',
          message: 'Only the target peer can accept or reject this request',
        });
        return;
      }
      if (session.status !== 'pending') {
        sendJson(ctx.ws, {
          type: 'error',
          code: 'INVALID_STATE',
          message: `Session is already ${session.status}`,
        });
        return;
      }

      if (msg.type === 'peer:accept') {
        session.status = 'active';
        await store.updatePeerSessionStatus(session.id, 'active');

        const requesterUser = await store.findUserById(session.requesterUserId);
        if (requesterUser) {
          sendToPeer(session.targetPeerId, {
            type: 'peer:accept',
            sessionId: session.id,
            peer: toPeerSummary(requesterUser),
          });
        }
        sendToPeer(session.requesterPeerId, {
          type: 'peer:accept',
          sessionId: session.id,
          peer: toPeerSummary(ctx.user),
        });
      } else {
        session.status = 'rejected';
        peerSessions.delete(session.id);
        await store.updatePeerSessionStatus(session.id, 'rejected');
        sendToPeer(session.requesterPeerId, {
          type: 'peer:reject',
          sessionId: session.id,
          byPeerId: senderPeerId,
          ...(msg.reason ? { reason: msg.reason } : {}),
        });
      }
      return;
    }

    const isParticipant =
      session.requesterPeerId === senderPeerId || session.targetPeerId === senderPeerId;
    if (!isParticipant) {
      sendJson(ctx.ws, {
        type: 'error',
        code: 'FORBIDDEN',
        message: 'Not authorized for this signaling session',
      });
      return;
    }

    const recipientPeerId =
      session.requesterPeerId === senderPeerId ? session.targetPeerId : session.requesterPeerId;

    if (msg.type === 'peer:close') {
      session.status = 'ended';
      peerSessions.delete(session.id);
      await store.updatePeerSessionStatus(session.id, 'ended');
      sendToPeer(recipientPeerId, {
        type: 'peer:close',
        sessionId: session.id,
        byPeerId: senderPeerId,
        ...(msg.reason ? { reason: msg.reason } : {}),
      });
      return;
    }

    // rtc:offer, rtc:answer, rtc:ice require active accepted session
    if (session.status !== 'active') {
      sendJson(ctx.ws, {
        type: 'error',
        code: 'INVALID_STATE',
        message: 'WebRTC signaling allowed only after peer acceptance',
      });
      return;
    }

    if (msg.type === 'rtc:offer') {
      sendToPeer(recipientPeerId, {
        type: 'rtc:offer',
        sessionId: session.id,
        fromPeerId: senderPeerId,
        sdp: msg.sdp,
      });
      return;
    }

    if (msg.type === 'rtc:answer') {
      sendToPeer(recipientPeerId, {
        type: 'rtc:answer',
        sessionId: session.id,
        fromPeerId: senderPeerId,
        sdp: msg.sdp,
      });
      return;
    }

    if (msg.type === 'rtc:ice') {
      sendToPeer(recipientPeerId, {
        type: 'rtc:ice',
        sessionId: session.id,
        fromPeerId: senderPeerId,
        candidate: msg.candidate,
      });
    }
  };

  httpServer.on('upgrade', async (req: IncomingMessage, socket, head) => {
    const reqUrl = new URL(req.url ?? '/', 'http://localhost');
    if (reqUrl.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    const origin = req.headers.origin;
    if (origin && !allowSet.has(origin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies[cookieName];
    const store = options.getStore();

    let initialAuth: { user: StoredUserRecord; sessionId: string } | null = null;
    if (cookieToken && store) {
      const found = await store.findActiveSessionByTokenHash(sha256Hex(cookieToken), new Date());
      if (found) {
        initialAuth = { user: found.user, sessionId: found.session.id };
      }
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      const ctx: SocketContext = {
        ws,
        user: null,
        authSessionId: null,
        isAlive: true,
        timestamps: [],
      };
      contexts.add(ctx);

      ws.on('error', (err) => {
        const msg = err instanceof Error ? err.message : 'ws_error';
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(msg.includes('Max payload') ? 1009 : 1011, 'WebSocket protocol error');
        } else {
          ws.terminate();
        }
      });

      if (initialAuth) {
        bindAuthenticatedContext(ctx, initialAuth.user, initialAuth.sessionId);
      } else {
        ctx.authTimer = setTimeout(() => {
          if (!ctx.user && ws.readyState === WebSocket.OPEN) {
            sendJson(ws, {
              type: 'error',
              code: 'AUTH_TIMEOUT',
              message: 'WebSocket authentication required',
            });
            ws.close(4001, 'Authentication timeout');
          }
        }, authTimeoutMs);
      }

      ws.on('pong', () => {
        ctx.isAlive = true;
      });

      ws.on('message', (data, isBinary) => {
        if (isBinary) {
          sendJson(ws, {
            type: 'error',
            code: 'UNSUPPORTED_FRAME',
            message: 'Signaling accepts text JSON frames only',
          });
          return;
        }
        void handleMessage(ctx, data.toString('utf8'));
      });

      ws.on('close', () => {
        if (ctx.authTimer) {
          clearTimeout(ctx.authTimer);
          ctx.authTimer = undefined;
        }
        contexts.delete(ctx);
        if (ctx.user) {
          const peerId = ctx.user.peerProfile.peerId;
          const set = socketsByPeerId.get(peerId);
          if (set) {
            set.delete(ctx);
            if (set.size === 0) {
              socketsByPeerId.delete(peerId);
              broadcastPresence(peerId, false);
              void cleanupPeerSessionsForPeer(peerId);
            }
          }
        }
      });
    });
  });

  const heartbeat = setInterval(() => {
    for (const ctx of contexts) {
      if (!ctx.isAlive) {
        ctx.ws.terminate();
        continue;
      }
      ctx.isAlive = false;
      ctx.ws.ping();
    }
  }, heartbeatIntervalMs);

  return {
    wss,
    disconnectAuthSession: (authSessionId: string) => {
      for (const ctx of contexts) {
        if (ctx.authSessionId === authSessionId && ctx.ws.readyState === WebSocket.OPEN) {
          ctx.ws.close(4001, 'Session revoked');
        }
      }
    },
    close: async () => {
      clearInterval(heartbeat);
      for (const ctx of contexts) {
        if (ctx.authTimer) clearTimeout(ctx.authTimer);
        ctx.ws.terminate();
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    },
  };
}
