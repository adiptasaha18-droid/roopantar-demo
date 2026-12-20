import { z } from 'zod';
import {
  fieldValueSchema,
  languageSchema,
  portalSnapshotSchema,
} from './domain.js';

export const inlineMediaSchema = z.strictObject({
  sourceId: z.string().trim().min(1).max(128).default('upload-1'),
  sourceKind: z.enum(['pdf', 'image', 'camera', 'voice']).default('image'),
  mimeType: z.enum([
    'application/pdf',
    'image/jpeg',
    'image/png',
    'image/webp',
    'audio/webm',
    'audio/wav',
    'audio/mpeg',
    'audio/ogg',
  ]),
  dataBase64: z.string().min(16).max(10_500_000),
  filename: z.string().trim().min(1).max(180).optional(),
});
export type InlineMedia = z.infer<typeof inlineMediaSchema>;

export const aiExtractRequestSchema = z.strictObject({
  language: languageSchema.default('en'),
  textInput: z.string().trim().max(8000).optional(),
  media: z.array(inlineMediaSchema).max(6).default([]),
  portalSnapshot: portalSnapshotSchema.optional(),
}).refine(
  (d) => Boolean(d.textInput) || d.media.length > 0,
  { message: 'Provide textInput or at least one media attachment (PDF, image, webcam, or voice audio).' },
);
export type AiExtractRequest = z.infer<typeof aiExtractRequestSchema>;

export const aiVoiceRequestSchema = z.strictObject({
  language: languageSchema.default('en'),
  audio: inlineMediaSchema.optional(),
  transcript: z.string().trim().min(1).max(4000).optional(),
  portalSnapshot: portalSnapshotSchema.optional(),
}).refine(
  (d) => Boolean(d.audio) || Boolean(d.transcript),
  { message: 'Provide either voice audio (base64) or a transcript.' },
);
export type AiVoiceRequest = z.infer<typeof aiVoiceRequestSchema>;

export const lineItemSchema = z.strictObject({
  label: z.string().trim().min(1).max(160),
  amount: z.number().finite().nonnegative(),
});

export const aiAuditRequestSchema = z.strictObject({
  language: languageSchema.default('en'),
  fields: z.record(z.string().min(1).max(128), fieldValueSchema),
  lineItems: z.array(lineItemSchema).max(100).optional(),
  claimedTotal: z.number().finite().nonnegative().optional(),
  admissionDate: z.string().trim().max(40).optional(),
  dischargeDate: z.string().trim().max(40).optional(),
  policyStartDate: z.string().trim().max(40).optional(),
  policyEndDate: z.string().trim().max(40).optional(),
  portalSnapshot: portalSnapshotSchema.optional(),
});
export type AiAuditRequest = z.infer<typeof aiAuditRequestSchema>;

export const aiTranslateErrorRequestSchema = z.strictObject({
  language: languageSchema.default('en'),
  rawError: z.string().trim().min(1).max(2000),
  fieldId: z.string().trim().max(128).optional(),
  fieldLabel: z.string().trim().max(240).optional(),
  currentValue: fieldValueSchema.optional(),
});
export type AiTranslateErrorRequest = z.infer<typeof aiTranslateErrorRequestSchema>;
