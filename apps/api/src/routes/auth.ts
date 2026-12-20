import { Router, type NextFunction, type Request, type Response } from 'express';
import { ZodError } from 'zod';
import type { DatabaseModels } from '../db/models.js';
import { AuthError, AuthService, type PublicUser } from '../db/auth-service.js';
import { apiErrorSchema, type ErrorCode } from '../../../../packages/contracts/src/api.js';

export interface AuthContext {
  user: PublicUser;
  session: { scope: 'web' | 'extension'; expiresAt: Date };
  rawToken: string;
}

export type DatabaseAccessor = () => { models: DatabaseModels };

function getRequestId(res: Response): string {
  return String(res.locals.requestId ?? '');
}

export function sendApiError(res: Response, status: number, code: ErrorCode, message: string): void {
  const payload = apiErrorSchema.parse({
    error: { code, message, requestId: getRequestId(res) },
  });
  res.status(status).json(payload);
}

function extractBearerToken(req: Request): string | null {
  const header = req.header('authorization');
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token.trim();
}

export function requireAuth(getDb: DatabaseAccessor) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const token = extractBearerToken(req);
      if (!token) {
        sendApiError(res, 401, 'UNAUTHORIZED', 'Authentication required.');
        return;
      }
      const { models } = getDb();
      const authService = new AuthService(models);
      const result = await authService.authenticate(token);
      if (!result) {
        sendApiError(res, 401, 'UNAUTHORIZED', 'Session is invalid or expired.');
        return;
      }
      res.locals.auth = { ...result, rawToken: token } satisfies AuthContext;
      next();
    } catch (err) {
      if (err instanceof Error && err.message === 'DATABASE_NOT_READY') {
        sendApiError(res, 503, 'SERVICE_UNAVAILABLE', 'Database is not ready.');
        return;
      }
      next(err);
    }
  };
}

export function createAuthRouter(getDb: DatabaseAccessor): Router {
  const router = Router();

  router.post('/register', async (req, res, next) => {
    try {
      const { models } = getDb();
      const authService = new AuthService(models);
      const result = await authService.register(req.body);
      res.status(201).json({ data: result, requestId: getRequestId(res) });
    } catch (err) {
      if (err instanceof ZodError) {
        sendApiError(res, 400, 'INVALID_REQUEST', err.issues[0]?.message ?? 'Invalid registration payload.');
        return;
      }
      if (err instanceof AuthError && err.code === 'EMAIL_TAKEN') {
        sendApiError(res, 409, 'CONFLICT', err.message);
        return;
      }
      if (err instanceof Error && err.message === 'DATABASE_NOT_READY') {
        sendApiError(res, 503, 'SERVICE_UNAVAILABLE', 'Database is not ready.');
        return;
      }
      next(err);
    }
  });

  router.post('/login', async (req, res, next) => {
    try {
      const { models } = getDb();
      const authService = new AuthService(models);
      const result = await authService.login(req.body);
      res.status(200).json({ data: result, requestId: getRequestId(res) });
    } catch (err) {
      if (err instanceof ZodError) {
        sendApiError(res, 400, 'INVALID_REQUEST', err.issues[0]?.message ?? 'Invalid login payload.');
        return;
      }
      if (err instanceof AuthError && err.code === 'INVALID_CREDENTIALS') {
        sendApiError(res, 401, 'UNAUTHORIZED', err.message);
        return;
      }
      if (err instanceof Error && err.message === 'DATABASE_NOT_READY') {
        sendApiError(res, 503, 'SERVICE_UNAVAILABLE', 'Database is not ready.');
        return;
      }
      next(err);
    }
  });

  router.post('/logout', requireAuth(getDb), async (_req, res, next) => {
    try {
      const { models } = getDb();
      const auth = res.locals.auth as AuthContext;
      const authService = new AuthService(models);
      await authService.logout(auth.rawToken);
      res.status(200).json({ data: { loggedOut: true }, requestId: getRequestId(res) });
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', requireAuth(getDb), (_req, res) => {
    const auth = res.locals.auth as AuthContext;
    res.status(200).json({
      data: { user: auth.user, session: auth.session },
      requestId: getRequestId(res),
    });
  });

  return router;
}
