import { PrismaClient } from '@prisma/client';
import type { DatabaseHealthStatus } from '@peerlink/shared-types';
import { env } from '../config/env.js';

let prismaInstance: PrismaClient | null = null;

export function getPrismaClient(): PrismaClient {
  if (!prismaInstance) {
    prismaInstance = new PrismaClient();
  }
  return prismaInstance;
}

export async function checkDatabaseHealth(): Promise<{
  status: DatabaseHealthStatus;
  latencyMs: number | null;
}> {
  if (!env.DATABASE_URL) {
    return { status: 'unconfigured', latencyMs: null };
  }

  const startedAt = performance.now();
  try {
    const prisma = getPrismaClient();
    await prisma.$queryRaw`SELECT 1`;
    return {
      status: 'connected',
      latencyMs: Math.round((performance.now() - startedAt) * 100) / 100,
    };
  } catch {
    return { status: 'disconnected', latencyMs: null };
  }
}
