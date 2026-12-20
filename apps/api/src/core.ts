import crypto from 'node:crypto';
import {
  apiErrorSchema,
  apiHealthResponseSchema,
  type AiMode,
  type ApiRuntime,
  type DatabaseStatus,
  type DependencyStatus,
  type ErrorCode,
} from '../../../packages/contracts/src/api.js';

export const API_HEALTH_PATH = '/api/health';

export function commonHeaders(requestId: string): Record<string, string> {
  return {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-request-id': requestId,
  };
}

export function apiError(
  status: number,
  code: ErrorCode,
  message: string,
  requestId: string,
  extra?: Record<string, string>,
): Response {
  const body = apiErrorSchema.parse({
    error: { code, message, requestId },
  });
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...commonHeaders(requestId), ...extra },
  });
}

export function routeApi(
  method: string,
  pathname: string,
  runtime: ApiRuntime,
  requestId: string = crypto.randomUUID(),
  databaseStatus: DatabaseStatus = 'not_connected',
  authStatus: DependencyStatus = 'not_connected',
  aiStatus: DependencyStatus = 'not_connected',
  mode: AiMode = 'mock',
): Response {
  if (pathname !== API_HEALTH_PATH) {
    return apiError(404, 'NOT_FOUND', 'Route not found.', requestId);
  }
  if (method !== 'GET' && method !== 'HEAD') {
    return apiError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.', requestId, {
      allow: 'GET, HEAD',
    });
  }
  const payload = apiHealthResponseSchema.parse({
    data: {
      status: 'ok',
      service: 'roopantar-api',
      apiVersion: 1,
      runtime,
      mode,
      timestamp: new Date().toISOString(),
      dependencies: {
        database: databaseStatus,
        auth: authStatus,
        ai: aiStatus,
      },
    },
    requestId,
  });
  return new Response(method === 'HEAD' ? null : JSON.stringify(payload), {
    status: 200,
    headers: commonHeaders(requestId),
  });
}
