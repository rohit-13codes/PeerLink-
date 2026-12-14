import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  DATABASE_URL: z.string().optional(),
  SESSION_COOKIE_NAME: z.string().min(1).default('peerlink_session'),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(168),
  INVITE_TTL_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  STUN_URLS: z.string().default('stun:stun.l.google.com:19302'),
  TURN_URLS: z.string().optional(),
  TURN_SHARED_SECRET: z.string().optional(),
  TURN_CREDENTIAL_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
  ML_SERVICE_URL: z.string().url().default('http://127.0.0.1:8000'),
});

export type AppEnv = z.infer<typeof envSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): AppEnv {
  return envSchema.parse(source);
}

export const env = loadEnv();
