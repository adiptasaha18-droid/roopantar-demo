import { z } from 'zod';

/** Shared API health and error contracts. */
export const apiRuntimeSchema = z.enum(['node-express', 'sites-worker']);
export type ApiRuntime = z.infer<typeof apiRuntimeSchema>;

export const databaseStatusSchema = z.enum(['not_connected', 'connecting', 'connected', 'unavailable']);
export type DatabaseStatus = z.infer<typeof databaseStatusSchema>;

export const dependencyStatusSchema = z.enum(['not_connected', 'connected']);
export type DependencyStatus = z.infer<typeof dependencyStatusSchema>;

export const aiModeSchema = z.enum(['mock', 'gemini']);
export type AiMode = z.infer<typeof aiModeSchema>;

export const healthSchema = z.object({
  status: z.literal('ok'),
  service: z.literal('roopantar-api'),
  apiVersion: z.literal(1),
  runtime: apiRuntimeSchema,
  mode: aiModeSchema,
  timestamp: z.iso.datetime(),
  dependencies: z.object({
    database: databaseStatusSchema,
    auth: dependencyStatusSchema,
    ai: dependencyStatusSchema,
  }).strict(),
}).strict();
export type Health = z.infer<typeof healthSchema>;

export const errorCodeSchema = z.enum([
  'NOT_FOUND',
  'METHOD_NOT_ALLOWED',
  'ORIGIN_NOT_ALLOWED',
  'RATE_LIMITED',
  'INVALID_REQUEST',
  'PAYLOAD_TOO_LARGE',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'CONFLICT',
  'SERVICE_UNAVAILABLE',
  'INTERNAL_ERROR',
]);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const requestIdSchema = z.uuid();

export const apiHealthResponseSchema = z.object({
  data: healthSchema,
  requestId: requestIdSchema,
}).strict();
export type ApiHealthResponse = z.infer<typeof apiHealthResponseSchema>;

export const apiErrorSchema = z.object({
  error: z.object({
    code: errorCodeSchema,
    message: z.string().min(1),
    requestId: requestIdSchema,
  }).strict(),
}).strict();
export type ApiError = z.infer<typeof apiErrorSchema>;
