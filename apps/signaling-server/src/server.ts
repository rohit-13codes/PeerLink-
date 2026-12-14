import { createServer } from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { getPrismaClient } from './db/prisma.js';
import {
  InMemoryIdentityStore,
  PrismaIdentityStore,
  type IdentityStore,
} from './repositories/store.js';
import { attachSignalingServer } from './ws/signalingServer.js';

let cachedStore: IdentityStore | null = null;
const useDevInMemory =
  env.NODE_ENV !== 'production' &&
  !env.DATABASE_URL &&
  process.env.PEERLINK_DEV_IN_MEMORY === '1';

const devStore = useDevInMemory ? new InMemoryIdentityStore() : undefined;
if (devStore) {
  console.log('[peerlink-api] Using PEERLINK_DEV_IN_MEMORY=1 local store (PostgreSQL unconfigured)');
}

const getStore = (): IdentityStore | null => {
  if (devStore) {
    return devStore;
  }
  if (!env.DATABASE_URL) return null;
  if (!cachedStore) {
    cachedStore = new PrismaIdentityStore(getPrismaClient());
  }
  return cachedStore;
};

let disconnectSession: (sessionId: string) => void = () => undefined;

const app = createApp({
  ...(devStore ? { identityStore: devStore } : {}),
  onSessionRevoked: (sessionId) => disconnectSession(sessionId),
});
const httpServer = createServer(app);

const allowedOrigins = env.CORS_ORIGIN.split(',').map((origin) => origin.trim());
const signaling = attachSignalingServer(httpServer, {
  getStore,
  allowedOrigins,
});
disconnectSession = signaling.disconnectAuthSession;

httpServer.listen(env.PORT, () => {
  console.log(`[peerlink-api] HTTP + WS listening on http://localhost:${env.PORT}`);
});
