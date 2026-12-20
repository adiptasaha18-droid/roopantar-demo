import { Router, type Response } from 'express';
import type { Connection } from 'mongoose';
import { ZodError, z } from 'zod';
import type { DatabaseModels } from '../db/models.js';
import { ApplicationRepository, DocumentRepository, RepositoryError } from '../db/repository.js';
import { ReceiptRepository } from '../db/receipt-repository.js';
import { requireAuth, sendApiError, type AuthContext } from './auth.js';
import {
  documentMetadataSchema,
  expectedRevisionSchema,
  mongoIdSchema,
  portalSnapshotSchema,
  proposedCandidatesSchema,
} from '../../../../packages/contracts/src/domain.js';
import { applicationWorkflowUpdateSchema } from '../../../../packages/contracts/src/auth.js';

export type FullDatabaseAccessor = () => { models: DatabaseModels; connection: Connection };

const renameBodySchema = z.strictObject({
  revision: expectedRevisionSchema,
  title: z.string().trim().min(1).max(120),
});

const snapshotBodySchema = z.strictObject({
  revision: expectedRevisionSchema,
  snapshot: portalSnapshotSchema,
});

const evidenceBodySchema = z.strictObject({
  revision: expectedRevisionSchema,
  candidates: proposedCandidatesSchema,
});

const documentBodySchema = z.strictObject({
  revision: expectedRevisionSchema,
  document: documentMetadataSchema,
});

const deleteBodySchema = z.strictObject({
  revision: expectedRevisionSchema,
});

function getRequestId(res: Response): string {
  return String(res.locals.requestId ?? '');
}

function handleRouteError(err: unknown, res: Response, next: (e: unknown) => void): void {
  if (err instanceof ZodError) {
    sendApiError(res, 400, 'INVALID_REQUEST', err.issues[0]?.message ?? 'Invalid request payload.');
    return;
  }
  if (err instanceof RepositoryError) {
    if (err.code === 'NOT_FOUND') {
      sendApiError(res, 404, 'NOT_FOUND', err.message);
      return;
    }
    sendApiError(res, 409, 'CONFLICT', err.message);
    return;
  }
  if (err instanceof Error && err.message === 'DATABASE_NOT_READY') {
    sendApiError(res, 503, 'SERVICE_UNAVAILABLE', 'Database is not ready.');
    return;
  }
  next(err);
}

export function createApplicationsRouter(getDb: FullDatabaseAccessor): Router {
  const router = Router();
  router.use(requireAuth(getDb));

  router.get('/', async (req, res, next) => {
    try {
      const { models, connection } = getDb();
      const auth = res.locals.auth as AuthContext;
      const limit = req.query.limit ? Number(req.query.limit) : 20;
      const repo = new ApplicationRepository(models, connection);
      const items = await repo.list(auth.user.id, Number.isFinite(limit) ? limit : 20);
      res.status(200).json({ data: items, requestId: getRequestId(res) });
    } catch (err) {
      handleRouteError(err, res, next);
    }
  });

  router.post('/', async (req, res, next) => {
    try {
      const { models, connection } = getDb();
      const auth = res.locals.auth as AuthContext;
      const repo = new ApplicationRepository(models, connection);
      const created = await repo.create(auth.user.id, req.body);
      res.status(201).json({ data: created, requestId: getRequestId(res) });
    } catch (err) {
      handleRouteError(err, res, next);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const id = mongoIdSchema.parse(req.params.id);
      const { models, connection } = getDb();
      const auth = res.locals.auth as AuthContext;
      const repo = new ApplicationRepository(models, connection);
      const item = await repo.get(auth.user.id, id);
      res.status(200).json({ data: item, requestId: getRequestId(res) });
    } catch (err) {
      handleRouteError(err, res, next);
    }
  });

  router.patch('/:id', async (req, res, next) => {
    try {
      const id = mongoIdSchema.parse(req.params.id);
      const body = renameBodySchema.parse(req.body);
      const { models, connection } = getDb();
      const auth = res.locals.auth as AuthContext;
      const repo = new ApplicationRepository(models, connection);
      const updated = await repo.rename(auth.user.id, id, body.revision, { title: body.title });
      res.status(200).json({ data: updated, requestId: getRequestId(res) });
    } catch (err) {
      handleRouteError(err, res, next);
    }
  });

  router.put('/:id/snapshot', async (req, res, next) => {
    try {
      const id = mongoIdSchema.parse(req.params.id);
      const body = snapshotBodySchema.parse(req.body);
      const { models, connection } = getDb();
      const auth = res.locals.auth as AuthContext;
      const repo = new ApplicationRepository(models, connection);
      const updated = await repo.saveSnapshot(auth.user.id, id, body.revision, body.snapshot);
      res.status(200).json({ data: updated, requestId: getRequestId(res) });
    } catch (err) {
      handleRouteError(err, res, next);
    }
  });

  router.put('/:id/evidence', async (req, res, next) => {
    try {
      const id = mongoIdSchema.parse(req.params.id);
      const body = evidenceBodySchema.parse(req.body);
      const { models, connection } = getDb();
      const auth = res.locals.auth as AuthContext;
      const repo = new ApplicationRepository(models, connection);
      const updated = await repo.replaceEvidence(auth.user.id, id, body.revision, body.candidates);
      res.status(200).json({ data: updated, requestId: getRequestId(res) });
    } catch (err) {
      handleRouteError(err, res, next);
    }
  });

  router.put('/:id/workflow', async (req, res, next) => {
    try {
      const id = mongoIdSchema.parse(req.params.id);
      const body = applicationWorkflowUpdateSchema.parse(req.body);
      const { models } = getDb();
      const auth = res.locals.auth as AuthContext;

      const setFields: Record<string, unknown> = {};
      if (body.mappings !== undefined) setFields.mappings = body.mappings;
      if (body.findings !== undefined) setFields.findings = body.findings;
      if (body.status !== undefined) setFields.status = body.status;

      const updated = await models.Application.findOneAndUpdate(
        {
          _id: id,
          userId: auth.user.id,
          revision: body.revision,
          status: { $ne: 'submitted_simulated' },
          expiresAt: { $gt: new Date() },
        },
        { $set: setFields, $inc: { revision: 1 } },
        { new: true, runValidators: true },
      );

      if (!updated) {
        const existing = await models.Application.findOne({
          _id: id,
          userId: auth.user.id,
          expiresAt: { $gt: new Date() },
        });
        if (!existing) throw new RepositoryError('NOT_FOUND');
        if (existing.status === 'submitted_simulated') {
          throw new RepositoryError('WORKFLOW_LOCKED');
        }
        throw new RepositoryError('STALE_REVISION');
      }

      res.status(200).json({ data: updated, requestId: getRequestId(res) });
    } catch (err) {
      handleRouteError(err, res, next);
    }
  });

  router.delete('/:id', async (req, res, next) => {
    try {
      const id = mongoIdSchema.parse(req.params.id);
      const rawRevision = req.query.revision !== undefined ? Number(req.query.revision) : req.body?.revision;
      const { revision } = deleteBodySchema.parse({ revision: rawRevision });
      const { models, connection } = getDb();
      const auth = res.locals.auth as AuthContext;
      const repo = new ApplicationRepository(models, connection);
      await repo.delete(auth.user.id, id, revision);
      res.status(200).json({ data: { deleted: true, id }, requestId: getRequestId(res) });
    } catch (err) {
      handleRouteError(err, res, next);
    }
  });

  // Documents sub-routes
  router.get('/:id/documents', async (req, res, next) => {
    try {
      const id = mongoIdSchema.parse(req.params.id);
      const { models, connection } = getDb();
      const auth = res.locals.auth as AuthContext;
      const docRepo = new DocumentRepository(models, connection);
      const docs = await docRepo.list(auth.user.id, id);
      res.status(200).json({ data: docs, requestId: getRequestId(res) });
    } catch (err) {
      handleRouteError(err, res, next);
    }
  });

  router.post('/:id/documents', async (req, res, next) => {
    try {
      const id = mongoIdSchema.parse(req.params.id);
      const body = documentBodySchema.parse(req.body);
      const { models, connection } = getDb();
      const auth = res.locals.auth as AuthContext;
      const docRepo = new DocumentRepository(models, connection);
      const created = await docRepo.createMetadata(auth.user.id, id, body.revision, body.document);
      res.status(201).json({ data: created, requestId: getRequestId(res) });
    } catch (err) {
      handleRouteError(err, res, next);
    }
  });

  // Receipts sub-routes
  router.get('/:id/receipts', async (req, res, next) => {
    try {
      const id = mongoIdSchema.parse(req.params.id);
      const { models } = getDb();
      const auth = res.locals.auth as AuthContext;
      const receiptRepo = new ReceiptRepository(models);
      const receipts = await receiptRepo.list(auth.user.id, id);
      res.status(200).json({ data: receipts, requestId: getRequestId(res) });
    } catch (err) {
      handleRouteError(err, res, next);
    }
  });

  router.post('/:id/receipts', async (req, res, next) => {
    try {
      const id = mongoIdSchema.parse(req.params.id);
      const { models } = getDb();
      const auth = res.locals.auth as AuthContext;
      const receiptRepo = new ReceiptRepository(models);
      const created = await receiptRepo.create(auth.user.id, id, req.body);
      res.status(201).json({ data: created, requestId: getRequestId(res) });
    } catch (err) {
      handleRouteError(err, res, next);
    }
  });

  return router;
}
