import { Router, type Response } from 'express';
import { ZodError } from 'zod';
import type { ApiConfig } from '../config.js';
import { GeminiService } from '../ai/gemini-service.js';
import { requireAuth, sendApiError, type DatabaseAccessor } from './auth.js';
import {
  aiAuditRequestSchema,
  aiExtractRequestSchema,
  aiTranslateErrorRequestSchema,
  aiVoiceRequestSchema,
} from '../../../../packages/contracts/src/ai.js';

function getRequestId(res: Response): string {
  return String(res.locals.requestId ?? '');
}

function handleAiError(err: unknown, res: Response, next: (e: unknown) => void): void {
  if (err instanceof ZodError) {
    sendApiError(res, 400, 'INVALID_REQUEST', err.issues[0]?.message ?? 'Invalid AI request payload.');
    return;
  }
  if (err instanceof Error && err.message.startsWith('GEMINI_')) {
    // Expose only safe diagnostic categories, never raw provider text, keys or prompts.
    const status = Number(/^GEMINI_HTTP_(\d{3})/.exec(err.message)?.[1] ?? 0);
    const advice = status === 429 ? 'Gemini quota or rate limit reached. Check Google AI Studio usage and billing, or retry later.' :
      status === 401 || status === 403 ? 'Gemini credential or project access was rejected. Check the private Render GEMINI_API_KEY and Google API permissions.' :
      status === 404 ? 'Gemini model is unavailable for this API key. Check GEMINI_MODEL against models available in Google AI Studio.' :
      status === 400 ? 'Gemini rejected the request. Check the configured key, model, region, API settings, or input format.' :
      status >= 500 ? 'Gemini service is temporarily unavailable. Retry later.' :
      'Gemini returned no usable response. Check the configured model and try again.';
    console.warn(JSON.stringify({event:'gemini_request_failed',providerHttpStatus:status||null,requestId:getRequestId(res)}));
    sendApiError(res, 503, 'SERVICE_UNAVAILABLE', advice + (status ? ' (Google HTTP '+status+')' : ''));
    return;
  }
  next(err);
}

export function createAiRouter(config: ApiConfig, getDb?: DatabaseAccessor): Router {
  const router = Router();
  const gemini = new GeminiService(config);

  if (getDb) {
    router.use(requireAuth(getDb));
  }

  router.post('/extract', async (req, res, next) => {
    try {
      const input = aiExtractRequestSchema.parse(req.body);
      const data = await gemini.extract(input);
      res.status(200).json({ data, requestId: getRequestId(res) });
    } catch (err) {
      handleAiError(err, res, next);
    }
  });

  router.post('/voice', async (req, res, next) => {
    try {
      const input = aiVoiceRequestSchema.parse(req.body);
      const data = await gemini.voice(input);
      res.status(200).json({ data, requestId: getRequestId(res) });
    } catch (err) {
      handleAiError(err, res, next);
    }
  });

  router.post('/audit', async (req, res, next) => {
    try {
      const input = aiAuditRequestSchema.parse(req.body);
      const data = await gemini.audit(input);
      res.status(200).json({ data, requestId: getRequestId(res) });
    } catch (err) {
      handleAiError(err, res, next);
    }
  });

  router.post('/translate-error', async (req, res, next) => {
    try {
      const input = aiTranslateErrorRequestSchema.parse(req.body);
      const data = await gemini.translateError(input);
      res.status(200).json({ data, requestId: getRequestId(res) });
    } catch (err) {
      handleAiError(err, res, next);
    }
  });

  return router;
}
