import { z } from 'zod';

const originSchema = z.string().url().refine((value) => {
  const url = new URL(value);
  return ['http:', 'https:'].includes(url.protocol) && url.origin === value && !url.username && !url.password;
}, 'WEB_ORIGIN must be an exact HTTP(S) origin, without paths or trailing slash.');

const environmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.enum(['127.0.0.1', '0.0.0.0', '::1']).default('127.0.0.1'),
  WEB_ORIGIN: originSchema.default('http://localhost:5173'),
  AI_MODE: z.enum(['mock', 'gemini']).default('mock'),
  GEMINI_API_KEY: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().min(10).max(512).optional(),
  ),
  GEMINI_MODEL: z.string().trim().min(1).max(100).default('gemini-2.5-flash'),
  MONGODB_URI: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().max(4096).refine((v) => /^mongodb(?:\+srv)?:\/\/[^\s]+$/.test(v), 'Expected MongoDB connection URI').optional(),
  ),
  MONGODB_DB: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,63}$/)
    .refine((v) => !['admin', 'config', 'local'].includes(v), 'Use an application database')
    .default('roopantar'),
});

export type ApiConfig = z.infer<typeof environmentSchema>;

export function readConfig(env: Record<string, string | undefined>): ApiConfig {
  const config = environmentSchema.parse(env);
  if (config.NODE_ENV === 'production') {
    if (!config.MONGODB_URI) throw new Error('Production requires a MongoDB URI.');
    if (!env.WEB_ORIGIN || !config.WEB_ORIGIN.startsWith('https://')) {
      throw new Error('Production requires an explicit HTTPS web origin.');
    }
  }
  if (config.AI_MODE === 'gemini' && !config.GEMINI_API_KEY) {
    throw new Error('AI_MODE=gemini requires GEMINI_API_KEY.');
  }
  return config;
}
