import { z } from 'zod';
import {
  expectedRevisionSchema,
  findingsSchema,
  languageSchema,
  mappingsSchema,
  sha256Schema,
  workflowStatusSchema,
} from './domain.js';

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Valid email address required');

export const sessionScopeSchema = z.enum(['web', 'extension']);
export type SessionScope = z.infer<typeof sessionScopeSchema>;

export const registerInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  email: emailSchema,
  password: z.string().min(8).max(128),
  language: languageSchema.default('en'),
  scope: sessionScopeSchema.default('web'),
});
export type RegisterInput = z.infer<typeof registerInputSchema>;

export const loginInputSchema = z.strictObject({
  email: emailSchema,
  password: z.string().min(1).max(128),
  scope: sessionScopeSchema.default('web'),
});
export type LoginInput = z.infer<typeof loginInputSchema>;

export const receiptInputSchema = z.strictObject({
  kind: z.enum(['preparation', 'submitted_simulated']),
  documentHashes: z.array(sha256Schema).max(100).default([]),
  workflowHash: sha256Schema,
  portalRef: z.string().trim().min(1).max(128).optional(),
}).refine(
  (data) => data.kind !== 'submitted_simulated' || Boolean(data.portalRef),
  { message: 'portalRef is required when kind is submitted_simulated', path: ['portalRef'] },
);
export type ReceiptInput = z.infer<typeof receiptInputSchema>;

export const applicationWorkflowUpdateSchema = z.strictObject({
  revision: expectedRevisionSchema,
  mappings: mappingsSchema.optional(),
  findings: findingsSchema.optional(),
  status: workflowStatusSchema.optional(),
}).refine(
  (data) => data.mappings !== undefined || data.findings !== undefined || data.status !== undefined,
  { message: 'At least one of mappings, findings, or status must be provided' },
);
export type ApplicationWorkflowUpdate = z.infer<typeof applicationWorkflowUpdateSchema>;
