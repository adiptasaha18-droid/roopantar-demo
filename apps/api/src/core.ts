import { apiHealthResponseSchema, apiErrorSchema, type ApiRuntime, type DatabaseStatus, type ErrorCode, type Health } from '../../../packages/contracts/src/api.js';

export const API_HEALTH_PATH = '/api/health';

export function commonHeaders(requestId: string): Headers {
  return new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-request-id': requestId,
  });
}

export function apiError(status: number, code: ErrorCode, message: string, requestId: string, extra?: Record<string, string>): Response {
  const headers = commonHeaders(requestId);
  for (const [key, value] of Object.entries(extra ?? {})) headers.set(key, value);
  const body = apiErrorSchema.parse({error: {code, message, requestId}});
  return new Response(JSON.stringify(body), {status, headers});
}

export function routeApi(method: string, pathname: string, runtime: ApiRuntime, requestId: string = crypto.randomUUID(), databaseStatus: DatabaseStatus = 'not_connected'): Response {
  if (pathname !== API_HEALTH_PATH) {
    return apiError(404, 'NOT_FOUND', 'This API endpoint does not exist.', requestId);
  }

  if (method !== 'GET' && method !== 'HEAD') {
    return apiError(405, 'METHOD_NOT_ALLOWED', 'Use GET or HEAD for this endpoint.', requestId, {allow:'GET, HEAD'});
  }

  const data: Health = {
    status: 'ok',
    service: 'roopantar-api',
    apiVersion: 1,
    runtime,
    mode: 'mock',
    timestamp: new Date().toISOString(),
    dependencies: {database:databaseStatus, auth:'not_connected', ai:'not_connected'},
  };
  const body = apiHealthResponseSchema.parse({data, requestId});
  return new Response(method === 'HEAD' ? null : JSON.stringify(body), {status:200, headers:commonHeaders(requestId)});
}
