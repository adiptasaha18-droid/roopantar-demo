import {z} from 'zod';

const shortId=z.string().min(1).max(128);
const shortText=z.string().min(1).max(240);
const nonnegative=z.number().int().nonnegative();
export const languageSchema=z.enum(['en','bn','hi']);
export const workflowStatusSchema=z.enum(['draft','scanned','intake','review','ready_to_fill','filling','filled','validated','submitted_simulated']);
export const fieldTypeSchema=z.enum(['text','email','tel','number','date','select','radio','checkbox','textarea','file']);
export const fieldValueSchema=z.union([z.string().max(4096),z.number().finite(),z.boolean(),z.null()]);
export const sha256Schema=z.string().regex(/^[a-f0-9]{64}$/);
export const mongoIdSchema=z.string().regex(/^[a-f0-9]{24}$/i);
export const portalOriginSchema=z.string().url().refine(value=>{try{const u=new URL(value);return ['https:','http:'].includes(u.protocol)&&u.origin===value;}catch{return false;}},'Exact HTTP(S) origin required');
export const fieldSchema=z.strictObject({
  id:shortId,label:shortText,semanticKey:shortId.optional(),section:shortText,
  type:fieldTypeSchema,required:z.boolean(),options:z.array(z.strictObject({label:shortText,value:z.string().max(500)})).max(200).optional(),
  constraints:z.strictObject({min:z.number().finite().optional(),max:z.number().finite().optional(),minLength:nonnegative.optional(),maxLength:nonnegative.optional(),pattern:z.string().max(500).optional(),accept:z.array(z.string().max(100)).max(20).optional(),maxBytes:nonnegative.optional(),width:z.number().int().positive().optional(),height:z.number().int().positive().optional()}),
  supported:z.boolean(),unsupportedReason:shortText.optional()
});
export const portalSnapshotSchema=z.strictObject({
  schemaVersion:z.literal(1),snapshotId:shortId,origin:portalOriginSchema,
  pathname:z.string().max(500).startsWith('/').refine(v=>!v.includes('?')&&!v.includes('#')),
  formTitle:shortText,fields:z.array(fieldSchema).max(300).refine(a=>new Set(a.map(x=>x.id)).size===a.length,'Field IDs must be unique'),
  scannedAt:z.iso.datetime(),fingerprint:sha256Schema
});
export const evidenceSchema=z.strictObject({
  sourceId:shortId,sourceKind:z.enum(['pdf','image','camera','voice','text','manual']),
  page:z.number().int().positive().optional(),quote:z.string().max(500).optional(),language:languageSchema.optional()
});
export const candidateSchema=z.strictObject({
  candidateId:shortId,semanticKey:shortId,value:fieldValueSchema,rawText:z.string().max(2048).nullable(),
  evidence:z.array(evidenceSchema).max(20),confidence:z.enum(['high','medium','low']),
  status:z.enum(['proposed','missing','uncertain','conflict','confirmed','rejected'])
});
export const candidatesSchema=z.array(candidateSchema).max(600).refine(a=>new Set(a.map(v=>v.candidateId)).size===a.length,'Candidate IDs must be unique');
export const proposedCandidatesSchema=candidatesSchema.refine(a=>a.every(x=>!['confirmed','rejected'].includes(x.status)),'Evidence intake cannot approve or reject values');
export const mappingSchema=z.strictObject({
  fieldId:shortId,candidateIds:z.array(shortId).max(30),proposedValue:fieldValueSchema,confirmedValue:fieldValueSchema.optional(),
  confirmation:z.enum(['pending','confirmed','manual']),reasonCode:shortId
});
export const mappingsSchema=z.array(mappingSchema).max(300);
export const findingSchema=z.strictObject({
  id:shortId,fieldIds:z.array(shortId).max(50),severity:z.enum(['blocker','warning','info']),
  code:z.enum(['REQUIRED','FORMAT','CONFLICT','UNCERTAIN','UPLOAD','STALE','UNSUPPORTED','CONSISTENCY']),
  messageKey:shortId,params:z.record(z.string().max(100),z.union([z.string().max(500),z.number().finite()]))
});
export const findingsSchema=z.array(findingSchema).max(500);
export const applicationInputSchema=z.strictObject({
  type:z.literal('scholarship'),title:z.string().trim().min(1).max(120).default('Scholarship application'),
  consentToStore:z.literal(true)
});
export const applicationRenameSchema=z.strictObject({title:z.string().trim().min(1).max(120)});
export const expectedRevisionSchema=nonnegative;
export const maxDocumentBytes=8*1024*1024;
export const documentMetadataSchema=z.strictObject({
  name:z.string().trim().min(1).max(180).refine(v=>!/[\/\\\x00-\x1f]/.test(v),'Filename only; path separators are not allowed'),
  mime:z.enum(['application/pdf','image/jpeg','image/png','audio/webm','audio/wav','audio/mpeg','audio/ogg']),
  size:z.number().int().positive().max(maxDocumentBytes),sha256:sha256Schema
});
export type WorkflowStatus=z.infer<typeof workflowStatusSchema>;
export type PortalSnapshot=z.infer<typeof portalSnapshotSchema>;
export type Candidate=z.infer<typeof candidateSchema>;
export type Mapping=z.infer<typeof mappingSchema>;
export type Finding=z.infer<typeof findingSchema>;
