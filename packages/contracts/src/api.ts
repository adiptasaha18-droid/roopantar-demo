import { z } from 'zod';

/** The first shared API contract: no application data or credentials. */
export const apiRuntimeSchema = z.enum(['node-express', 'sites-worker']);
export type ApiRuntime = z.infer<typeof apiRuntimeSchema>;
export const databaseStatusSchema = z.enum(['not_connected', 'connecting', 'connected', 'unavailable']);
export type DatabaseStatus = z.infer<typeof databaseStatusSchema>;
export const healthSchema = z.object({
  status: z.literal('ok'),
  service: z.literal('roopantar-api'),
  apiVersion: z.literal(1),
  runtime: apiRuntimeSchema,
  mode: z.literal('mock'),
  timestamp: z.iso.datetime(),
  dependencies: z.object({
    database: databaseStatusSchema,
    auth: z.literal('not_connected'),
    ai: z.literal('not_connected'),
  }).strict(),
}).strict();
export type Health = z.infer<typeof healthSchema>;
export const errorCodeSchema = z.enum(['NOT_FOUND', 'METHOD_NOT_ALLOWED', 'ORIGIN_NOT_ALLOWED', 'RATE_LIMITED', 'INVALID_REQUEST', 'PAYLOAD_TOO_LARGE', 'INTERNAL_ERROR']);
export type ErrorCode = z.infer<typeof errorCodeSchema>;
export const requestIdSchema = z.uuid();
export const apiHealthResponseSchema = z.object({data: healthSchema, requestId: requestIdSchema}).strict();
export type ApiHealthResponse = z.infer<typeof apiHealthResponseSchema>;
export const apiErrorSchema = z.object({
  error: z.object({code: errorCodeSchema, message: z.string().min(1), requestId: requestIdSchema}).strict()
}).strict();
export type ApiError = z.infer<typeof apiErrorSchema>;
