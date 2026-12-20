import {Types,type Connection} from 'mongoose';
import {applicationInputSchema,applicationRenameSchema,expectedRevisionSchema,mongoIdSchema,portalSnapshotSchema,proposedCandidatesSchema,documentMetadataSchema} from '../../../../packages/contracts/src/domain.js';
import {DRAFT_RETENTION_MS,DOCUMENT_RETENTION_MS,type DatabaseModels,type ApplicationRecord} from './models.js';

export class RepositoryError extends Error {
  constructor(public readonly code:'NOT_FOUND'|'STALE_REVISION'|'WORKFLOW_LOCKED'){super(code);this.name='RepositoryError';}
}
function oid(input:string){return new Types.ObjectId(mongoIdSchema.parse(input));}
function owned(owner:string,id:string){return {_id:oid(id),userId:oid(owner),expiresAt:{$gt:new Date()}};}
function writable(){return {status:{$nin:['filling','submitted_simulated']}};}

/** Internal persistence boundary, not exposed until authenticated routes exist.
 * Owner comes from future verified session, never a caller-controlled request body.
 */
export class ApplicationRepository{
  constructor(private readonly models:DatabaseModels,private readonly connection:Connection){}
  async create(owner:string,input:unknown){
    const userId=oid(owner);
    const data=applicationInputSchema.parse(input);
    if(!await this.models.User.exists({_id:userId}))throw new RepositoryError('NOT_FOUND');
    return this.models.Application.create({userId,type:data.type,title:data.title,consentToStore:true,revision:0,status:'draft',expiresAt:new Date(Date.now()+DRAFT_RETENTION_MS)});
  }
  async get(owner:string,id:string){return this.models.Application.findOne(owned(owner,id)).lean();}
  async list(owner:string,limit=20){
    const userId=oid(owner);
    if(!Number.isInteger(limit)||limit<1||limit>50)throw new Error('INVALID_LIMIT');
    return this.models.Application.find({userId,expiresAt:{$gt:new Date()}}).sort({updatedAt:-1,_id:-1}).limit(limit).lean();
  }
  private async mutate(owner:string,id:string,expectedRevision:number,set:Partial<ApplicationRecord>){
    const scope=owned(owner,id);
    const expected=expectedRevisionSchema.parse(expectedRevision);
    const result=await this.models.Application.findOneAndUpdate({...scope,revision:expected,...writable()},{$set:set,$inc:{revision:1}},{new:true,runValidators:true}).lean();
    if(result)return result;
    const exists=await this.models.Application.findOne(scope).select('revision status').lean();
    if(!exists)throw new RepositoryError('NOT_FOUND');
    if(exists.revision!==expected)throw new RepositoryError('STALE_REVISION');
    throw new RepositoryError('WORKFLOW_LOCKED');
  }
  async rename(owner:string,id:string,revision:number,input:unknown){
    const parsed=applicationRenameSchema.parse(input);
    return this.mutate(owner,id,revision,{title:parsed.title});
  }
  async saveSnapshot(owner:string,id:string,revision:number,input:unknown){
    const snapshot=portalSnapshotSchema.parse(input);
    // Conservatively invalidate downstream mappings and validation on every rescan.
    return this.mutate(owner,id,revision,{portalSchema:snapshot,candidates:[],mappings:[],findings:[],status:'scanned'});
  }
  async replaceEvidence(owner:string,id:string,revision:number,input:unknown){
    const candidates=proposedCandidatesSchema.parse(input);
    return this.mutate(owner,id,revision,{candidates,mappings:[],findings:[],status:'intake'});
  }
  async delete(owner:string,id:string,revision:number){
    const scope=owned(owner,id);
    const expected=expectedRevisionSchema.parse(revision);
    // Atlas supports multi-document transactions. Do not silently do a partial cascade.
    await this.connection.transaction(async session=>{
      const app=await this.models.Application.findOne(scope).session(session).lean();
      if(!app)throw new RepositoryError('NOT_FOUND');
      if(app.revision!==expected)throw new RepositoryError('STALE_REVISION');
      const result=await this.models.Application.deleteOne({...scope,revision:expected},{session});
      if(result.deletedCount!==1)throw new RepositoryError('STALE_REVISION');
      await this.models.Document.deleteMany({userId:scope.userId,applicationId:scope._id},{session});
      await this.models.Receipt.deleteMany({userId:scope.userId,applicationId:scope._id},{session});
    });
  }
}

/** Only metadata and a digest are accepted, never raw bytes. */
export class DocumentRepository{
  constructor(private readonly models:DatabaseModels,private readonly connection:Connection){}
  async createMetadata(owner:string,applicationId:string,revision:number,input:unknown){
    const scope=owned(owner,applicationId);
    const expected=expectedRevisionSchema.parse(revision);
    const data=documentMetadataSchema.parse(input);
    return this.connection.transaction(async session=>{
      // Updating the parent revision inside the transaction prevents orphaned documents
      // if another transaction concurrently deletes or modifies the application.
      const app=await this.models.Application.findOneAndUpdate(
        {...scope,revision:expected,...writable()},
        {$set:{status:'intake',candidates:[],mappings:[],findings:[]},$inc:{revision:1}},
        {new:true,runValidators:true,session}
      ).select('expiresAt revision').lean();
      if(!app){
        const exists=await this.models.Application.findOne(scope).select('revision status').session(session).lean();
        if(!exists)throw new RepositoryError('NOT_FOUND');
        if(exists.revision!==expected)throw new RepositoryError('STALE_REVISION');
        throw new RepositoryError('WORKFLOW_LOCKED');
      }
      const [document]=await this.models.Document.create([{
        userId:scope.userId,applicationId:scope._id,...data,extraction:[],status:'queued',
        expiresAt:new Date(Math.min(app.expiresAt.getTime(),Date.now()+DOCUMENT_RETENTION_MS))
      }],{session});
      return {document,revision:app.revision};
    });
  }
  async list(owner:string,applicationId:string){
    const scope=owned(owner,applicationId);
    const app=await this.models.Application.exists(scope);
    if(!app)throw new RepositoryError('NOT_FOUND');
    return this.models.Document.find({userId:scope.userId,applicationId:scope._id,expiresAt:{$gt:new Date()}}).sort({createdAt:-1}).limit(50).lean();
  }
}
