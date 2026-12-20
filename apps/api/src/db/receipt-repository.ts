import type { DatabaseModels } from './models.js';
import { RepositoryError } from './repository.js';
import { receiptInputSchema, type ReceiptInput } from '../../../../packages/contracts/src/auth.js';

const RECEIPT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export class ReceiptRepository {
  constructor(private readonly models: DatabaseModels) {}

  async create(owner: string, applicationId: string, rawInput: ReceiptInput) {
    const input = receiptInputSchema.parse(rawInput);
    const exists = await this.models.Application.exists({
      _id: applicationId,
      userId: owner,
      expiresAt: { $gt: new Date() },
    });
    if (!exists) {
      throw new RepositoryError('NOT_FOUND');
    }

    const expiresAt = new Date(Date.now() + RECEIPT_RETENTION_MS);
    return this.models.Receipt.create({
      userId: owner,
      applicationId,
      kind: input.kind,
      documentHashes: input.documentHashes,
      workflowHash: input.workflowHash,
      ...(input.portalRef ? { portalRef: input.portalRef } : {}),
      expiresAt,
    });
  }

  async list(owner: string, applicationId: string) {
    const exists = await this.models.Application.exists({
      _id: applicationId,
      userId: owner,
      expiresAt: { $gt: new Date() },
    });
    if (!exists) {
      throw new RepositoryError('NOT_FOUND');
    }

    return this.models.Receipt.find({
      userId: owner,
      applicationId,
      expiresAt: { $gt: new Date() },
    })
      .sort({ createdAt: -1 })
      .limit(50);
  }
}
