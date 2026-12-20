import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import type { ApiConfig } from './config.js';
import type { DatabaseManager } from './db/connection.js';
import { routeApi } from './core.js';
import { createAuthRouter, sendApiError } from './routes/auth.js';
import { createApplicationsRouter } from './routes/applications.js';
import { createAiRouter } from './routes/ai.js';
import type { DatabaseStatus } from '../../../packages/contracts/src/api.js';

export interface CreateAppOptions {
  rateLimitRequests?: number;
  databaseHealth?: () => Promise<DatabaseStatus>;
  database?: Pick<DatabaseManager, 'models' | 'connection' | 'health'>;
}

function requestId(res: Response): string {
  return String(res.locals.requestId);
}

export function createApp(config: ApiConfig, options: CreateAppOptions = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);

  const getDbHealth =
    options.databaseHealth ??
    (options.database ? () => options.database!.health() : async () => 'not_connected' as const);
  const getDb = () => {
    if (!options.database) throw new Error('DATABASE_NOT_READY');
    return { models: options.database.models, connection: options.database.connection };
  };

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));

  app.use((_req, res, next) => {
    const id = crypto.randomUUID();
    res.locals.requestId = id;
    res.setHeader('X-Request-ID', id);
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use((req, res, next) => {
    const origin = req.header('origin');
    if (origin && origin !== config.WEB_ORIGIN && !origin.startsWith('chrome-extension://')) {
      sendApiError(res, 403, 'ORIGIN_NOT_ALLOWED', 'Origin is not allowed.');
      return;
    }
    next();
  });

  app.use(
    cors({
      origin: (o, cb) => cb(null, !o || o === config.WEB_ORIGIN || o.startsWith('chrome-extension://')),
      methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      exposedHeaders: ['X-Request-ID'],
      credentials: false,
      optionsSuccessStatus: 204,
    }),
  );

  app.all('/api/ready', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      sendApiError(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed.');
      return;
    }
    const database = await getDbHealth();
    const ready = database === 'connected';
    const body = { status: ready ? 'ready' : 'not_ready', database };
    res.status(ready ? 200 : 503);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.json(body);
  });

  app.use(
    rateLimit({
      windowMs: 60_000,
      limit: options.rateLimitRequests ?? 120,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (_req, res) => {
        sendApiError(res, 429, 'RATE_LIMITED', 'Too many requests.');
      },
    }),
  );

  // Mount /api/ai BEFORE the 64kb global JSON limit so multimodal PDFs, photos, and voice audio (up to 12MB) work cleanly
  app.use('/api/ai', express.json({ limit: '12mb', strict: true }), createAiRouter(config, options.database ? getDb : undefined));

  app.use(express.json({ limit: '64kb', strict: true }));

  if (options.database) {
    app.use('/api/auth', createAuthRouter(getDb));
    app.use('/api/applications', createApplicationsRouter(getDb));
  }

  app.use(async (req, res) => {
    const parsed = new URL(req.originalUrl, 'http://localhost');
    const databaseStatus = await getDbHealth();
    const authStatus = options.database && databaseStatus === 'connected' ? 'connected' : 'not_connected';
    const aiStatus = config.AI_MODE === 'gemini' && Boolean(config.GEMINI_API_KEY) ? 'connected' : 'not_connected';
    const response = routeApi(
      req.method,
      parsed.pathname,
      'node-express',
      requestId(res),
      databaseStatus,
      authStatus,
      aiStatus,
      config.AI_MODE,
    );
    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    const text = await response.text();
    res.send(text);
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const errObj = err as { type?: string };
    if (errObj?.type === 'entity.too.large') {
      sendApiError(res, 413, 'PAYLOAD_TOO_LARGE', 'Request payload exceeds limit.');
      return;
    }
    if (errObj?.type === 'entity.parse.failed') {
      sendApiError(res, 400, 'INVALID_REQUEST', 'Malformed JSON body.');
      return;
    }
    console.error(JSON.stringify({ level: 'error', code: 'INTERNAL_ERROR', requestId: requestId(res) }));
    sendApiError(res, 500, 'INTERNAL_ERROR', 'Internal server error.');
  });

  return app;
}
