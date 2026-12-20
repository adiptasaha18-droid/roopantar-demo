import {Schema, type Connection, type Model, Types} from 'mongoose';
import {portalSnapshotSchema, candidatesSchema, mappingsSchema, findingsSchema, type PortalSnapshot, type Candidate,type Mapping,type Finding,type WorkflowStatus,languageSchema,workflowStatusSchema,documentMetadataSchema,maxDocumentBytes} from '../../../../packages/contracts/src/domain.js';

export const DRAFT_RETENTION_MS=7*24*60*60*1000;
export const DOCUMENT_RETENTION_MS=24*60*60*1000;
const oid=Schema.Types.ObjectId;
const hashPattern=/^[a-f0-9]{64}$/;
const dateRequired={type:Date,required:true};
const opts={timestamps:true,strict:'throw',versionKey:false} as const;
const nonnegativeInteger=(v:number)=>Number.isInteger(v)&&v>=0;
const allowedDocumentMimes=documentMetadataSchema.shape.mime.options;

export interface UserRecord {
  name:string;email:string;passwordHash:string;language:'en'|'bn'|'hi';createdAt:Date;updatedAt:Date;
}
export interface SessionRecord {
  owner:Types.ObjectId;tokenHash:string;scope:'web'|'extension';expiresAt:Date;revokedAt:Date|null;createdAt:Date;updatedAt:Date;
}
export interface ApplicationRecord {
  userId:Types.ObjectId;type:'scholarship';title:string;revision:number;portalSchema:PortalSnapshot|null;
  candidates:Candidate[];mappings:Mapping[];findings:Finding[];status:WorkflowStatus;
  consentToStore:true;expiresAt:Date;createdAt:Date;updatedAt:Date;
}
export interface DocumentRecord {
  userId:Types.ObjectId;applicationId:Types.ObjectId;name:string;mime:string;size:number;sha256:string;
  extraction:Candidate[];status:'queued'|'extracted'|'failed';expiresAt:Date;createdAt:Date;updatedAt:Date;
}
export interface ReceiptRecord {
  userId:Types.ObjectId;applicationId:Types.ObjectId;kind:'preparation'|'submitted_simulated';
  documentHashes:string[];workflowHash:string;portalRef?:string;expiresAt:Date;createdAt:Date;updatedAt:Date;
}

const userSchema=new Schema<UserRecord>({
  name:{type:String,required:true,trim:true,maxlength:120},
  email:{type:String,required:true,trim:true,lowercase:true,maxlength:254,match:/^[^\s@]+@[^\s@]+\.[^\s@]+$/},
  passwordHash:{type:String,required:true,select:false,minlength:20,maxlength:512},
  language:{type:String,enum:languageSchema.options,default:'en',required:true},
},opts);
userSchema.index({email:1},{unique:true,name:'unique_user_email'});
userSchema.set('toJSON',{transform:(_doc,ret)=>{delete (ret as Partial<UserRecord>).passwordHash;return ret;}});

const sessionSchema=new Schema<SessionRecord>({
  owner:{type:oid,ref:'User',required:true},
  tokenHash:{type:String,required:true,match:hashPattern,select:false},
  scope:{type:String,enum:['web','extension'],required:true},
  expiresAt:dateRequired,revokedAt:{type:Date,default:null}
},opts);
sessionSchema.index({tokenHash:1},{unique:true,name:'unique_session_token_hash'});
sessionSchema.index({owner:1,revokedAt:1},{name:'owner_active_sessions'});
sessionSchema.index({expiresAt:1},{expireAfterSeconds:0,name:'session_expiry'});
sessionSchema.set('toJSON',{transform:(_doc,ret)=>{delete (ret as Partial<SessionRecord>).tokenHash;return ret;}});

const applicationSchema=new Schema<ApplicationRecord>({
  userId:{type:oid,ref:'User',required:true,immutable:true},
  type:{type:String,enum:['scholarship'],required:true,immutable:true},
  title:{type:String,required:true,trim:true,maxlength:120},
  revision:{type:Number,required:true,default:0,validate:nonnegativeInteger},
  portalSchema:{type:Schema.Types.Mixed,default:null,validate:(v:unknown)=>v===null||portalSnapshotSchema.safeParse(v).success},
  candidates:{type:Schema.Types.Mixed,default:[],validate:(v:unknown)=>candidatesSchema.safeParse(v).success},
  mappings:{type:Schema.Types.Mixed,default:[],validate:(v:unknown)=>mappingsSchema.safeParse(v).success},
  findings:{type:Schema.Types.Mixed,default:[],validate:(v:unknown)=>findingsSchema.safeParse(v).success},
  status:{type:String,enum:workflowStatusSchema.options,default:'draft',required:true},
  consentToStore:{type:Boolean,required:true,validate:(v:boolean)=>v===true,immutable:true},
  expiresAt:dateRequired
},opts);
applicationSchema.index({userId:1,updatedAt:-1},{name:'owner_recent_applications'});
applicationSchema.index({expiresAt:1},{expireAfterSeconds:0,name:'application_expiry'});

const documentSchema=new Schema<DocumentRecord>({
  userId:{type:oid,ref:'User',required:true,immutable:true},
  applicationId:{type:oid,ref:'Application',required:true,immutable:true},
  name:{type:String,required:true,maxlength:180,validate:(v:string)=>!/[\/\\\x00-\x1f]/.test(v)},
  mime:{type:String,enum:allowedDocumentMimes,required:true},
  size:{type:Number,required:true,min:1,max:maxDocumentBytes,validate:nonnegativeInteger},
  sha256:{type:String,required:true,match:hashPattern},
  extraction:{type:Schema.Types.Mixed,default:[],validate:(v:unknown)=>candidatesSchema.safeParse(v).success},
  status:{type:String,enum:['queued','extracted','failed'],default:'queued',required:true},
  expiresAt:dateRequired,
},opts);
documentSchema.index({userId:1,applicationId:1,createdAt:-1},{name:'owner_application_documents'});
documentSchema.index({expiresAt:1},{expireAfterSeconds:0,name:'document_expiry'});

const receiptSchema=new Schema<ReceiptRecord>({
  userId:{type:oid,ref:'User',required:true,immutable:true},
  applicationId:{type:oid,ref:'Application',required:true,immutable:true},
  kind:{type:String,enum:['preparation','submitted_simulated'],required:true,immutable:true},
  documentHashes:{type:[String],default:[],validate:(v:string[])=>v.length<=100&&v.every(hash=>hashPattern.test(hash)),immutable:true},
  workflowHash:{type:String,required:true,match:hashPattern,immutable:true},
  portalRef:{type:String,maxlength:128,required:function(this:ReceiptRecord){return this.kind==='submitted_simulated';},immutable:true},
  expiresAt:dateRequired
},opts);
receiptSchema.index({userId:1,applicationId:1,createdAt:-1},{name:'owner_application_receipts'});
receiptSchema.index({expiresAt:1},{expireAfterSeconds:0,name:'receipt_expiry'});

export interface DatabaseModels {
  User:Model<UserRecord>;Session:Model<SessionRecord>;Application:Model<ApplicationRecord>;Document:Model<DocumentRecord>;Receipt:Model<ReceiptRecord>;
}
export function createModels(conn:Connection):DatabaseModels {
  return {
    User:(conn.models.User as Model<UserRecord>|undefined)??conn.model('User',userSchema,'users'),
    Session:(conn.models.Session as Model<SessionRecord>|undefined)??conn.model('Session',sessionSchema,'sessions'),
    Application:(conn.models.Application as Model<ApplicationRecord>|undefined)??conn.model('Application',applicationSchema,'applications'),
    Document:(conn.models.Document as Model<DocumentRecord>|undefined)??conn.model('Document',documentSchema,'documents'),
    Receipt:(conn.models.Receipt as Model<ReceiptRecord>|undefined)??conn.model('Receipt',receiptSchema,'receipts'),
  };
}
export async function initializeIndexes(models:DatabaseModels){
  // Build declared indexes, never drop existing production indexes.
  for(const model of Object.values(models)) await model.createIndexes();
}
