import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {Types} from 'mongoose';
import {DatabaseManager} from '../src/db/connection.js';
import {ApplicationRepository,DocumentRepository,RepositoryError} from '../src/db/repository.js';
import {DRAFT_RETENTION_MS,DOCUMENT_RETENTION_MS} from '../src/db/models.js';
import {createApp} from '../src/app.js';
import {readConfig} from '../src/config.js';
import {apiHealthResponseSchema} from '../../../packages/contracts/src/api.js';

const uri=process.env.ROOPANTAR_TEST_MONGODB_URI;
assert(uri&&/^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=roopantar_test$/.test(uri),'Integration test requires the isolated loopback replica set.');
const manager=new DatabaseManager({MONGODB_URI:uri,MONGODB_DB:'roopantar_integration'});
let apps:ApplicationRepository;
let docs:DocumentRepository;
let owner:string,other:string;
const snapshot={schemaVersion:1,snapshotId:'fictional-v1',origin:'https://scholarship.demo.test',pathname:'/application',formTitle:'Synthetic application',fields:[{id:'student',label:'Student Name',section:'Personal',type:'text',required:true,constraints:{},supported:true}],scannedAt:new Date().toISOString(),fingerprint:'a'.repeat(64)};
const candidate={candidateId:'candidate-1',semanticKey:'name',value:'Demo Student',rawText:'Demo Student',evidence:[{sourceId:'sample-text',sourceKind:'manual'}],confidence:'high',status:'proposed'};
async function create(ownerId=owner){return apps.create(ownerId,{type:'scholarship',consentToStore:true,title:'Fictional scholarship'});}
function code(expected:string){return (error:unknown)=>error instanceof RepositoryError&&error.code===expected;}

before(async()=>{
  assert.equal(await manager.start(),true,'MongoDB connection and indexes failed');
  apps=new ApplicationRepository(manager.models,manager.connection);
  docs=new DocumentRepository(manager.models,manager.connection);
  const u=await manager.models.User.create({name:'Demo Owner',email:'demo-owner@example.test',passwordHash:'TEST_ONLY_NOT_VALID_PASSWORD_HASH_A',language:'en'});
  const v=await manager.models.User.create({name:'Demo Other',email:'demo-other@example.test',passwordHash:'TEST_ONLY_NOT_VALID_PASSWORD_HASH_B',language:'bn'});
  owner=u._id.toString();other=v._id.toString();
});
after(async()=>{await manager.close()});

test('MongoDB connection pings and creates actual collections and indexes',async()=>{
  assert.equal(await manager.health(),'connected');
  const names=(await manager.connection.db!.listCollections().toArray()).map(c=>c.name);
  for(const name of ['users','sessions','applications','documents','receipts'])assert.ok(names.includes(name),name);
  const userIndexes=await manager.models.User.collection.indexes();
  assert.ok(userIndexes.some(i=>i.key.email===1&&i.unique===true));
  for(const model of [manager.models.Session,manager.models.Application,manager.models.Document,manager.models.Receipt]){
    const indexes=await model.collection.indexes();
    assert.ok(indexes.some(i=>i.key.expiresAt===1&&i.expireAfterSeconds===0));
  }
});
test('unique normalized email and password hashes excluded from normal reads',async()=>{
  await assert.rejects(manager.models.User.create({name:'Duplicate',email:'DEMO-OWNER@EXAMPLE.TEST',passwordHash:'TEST_ONLY_NOT_VALID_PASSWORD_HASH_C'}),(e:unknown)=>!!e&&typeof e==='object'&&'code'in e&&e.code===11000);
  const profile=await manager.models.User.findById(owner).lean();
  assert(profile);assert.equal(profile.passwordHash,undefined);
  const explicit=await manager.models.User.findById(owner).select('+passwordHash');
  assert(explicit);assert.ok(explicit.passwordHash);assert.equal('passwordHash'in explicit.toJSON(),false);
});
test('create and read stored draft; owner scopes and explicit consent',async()=>{
  const draft=await create();
  const id=draft._id.toString();
  assert.equal(draft.revision,0);assert.equal(draft.status,'draft');
  assert(draft.expiresAt.getTime()<=Date.now()+DRAFT_RETENTION_MS);
  const loaded=await apps.get(owner,id);
  assert.equal(loaded?.title,'Fictional scholarship');
  assert.equal(await apps.get(other,id),null);
  assert.equal((await apps.list(other)).some(x=>x._id.toString()===id),false);
  await assert.rejects(apps.create(owner,{type:'scholarship',consentToStore:false}));
});
test('revision CAS is atomic and foreign/stale writes are blocked',async()=>{
  const draft=await create(),id=draft._id.toString();
  const updates=await Promise.allSettled([apps.rename(owner,id,0,{title:'Rename A'}),apps.rename(owner,id,0,{title:'Rename B'})]);
  assert.equal(updates.filter(r=>r.status==='fulfilled').length,1);
  const rejected=updates.find(r=>r.status==='rejected');
  assert(rejected?.status==='rejected'&&code('STALE_REVISION')(rejected.reason));
  assert.equal((await apps.get(owner,id))?.revision,1);
  await assert.rejects(apps.rename(other,id,1,{title:'Unowned change'}),code('NOT_FOUND'));
  await assert.rejects(apps.rename(owner,id,1,{title:'Illegal status',status:'submitted_simulated'}));
});
test('snapshot and evidence stored; rescans clear old downstream state and block self-approval',async()=>{
  const draft=await create(),id=draft._id.toString();
  const scanned=await apps.saveSnapshot(owner,id,0,snapshot);
  assert.equal(scanned.status,'scanned');assert.equal(scanned.portalSchema?.snapshotId,'fictional-v1');
  const intake=await apps.replaceEvidence(owner,id,1,[candidate]);
  assert.equal(intake.status,'intake');assert.equal(intake.candidates[0].value,'Demo Student');
  await assert.rejects(apps.replaceEvidence(owner,id,2,[{...candidate,status:'confirmed'}]));
  const rescanned=await apps.saveSnapshot(owner,id,2,{...snapshot,snapshotId:'fictional-v2'});
  assert.equal(rescanned.revision,3);assert.deepEqual(rescanned.candidates,[]);assert.deepEqual(rescanned.mappings,[]);assert.deepEqual(rescanned.findings,[]);
});
test('metadata-only document transaction updates app revision and rejects raw bytes or foreign owners',async()=>{
  const draft=await create(),id=draft._id.toString();
  const meta={name:'demo.pdf',mime:'application/pdf',size:1234,sha256:'b'.repeat(64)};
  const result=await docs.createMetadata(owner,id,0,meta);
  assert.equal(result.revision,1);
  assert.equal(result.document.sha256,meta.sha256);
  assert(result.document.expiresAt.getTime()<=Date.now()+DOCUMENT_RETENTION_MS);
  const listed=await docs.list(owner,id);
  assert.equal(listed.length,1);assert.equal('rawBytes'in listed[0],false);
  assert.equal((await apps.get(owner,id))?.revision,1);
  await assert.rejects(docs.createMetadata(owner,id,0,meta),code('STALE_REVISION'));
  await assert.rejects(docs.createMetadata(other,id,1,meta),code('NOT_FOUND'));
  await assert.rejects(docs.createMetadata(owner,id,1,{...meta,rawBytes:'synthetic'}));
  await assert.rejects(docs.list(other,id),code('NOT_FOUND'));
});
test('session hash is private and submitted receipt metadata requires a portal reference',async()=>{
  const session=await manager.models.Session.create({owner:new Types.ObjectId(owner),tokenHash:'c'.repeat(64),scope:'web',expiresAt:new Date(Date.now()+60_000)});
  assert.equal((await manager.models.Session.findById(session._id).lean())?.tokenHash,undefined);
  assert.equal('tokenHash'in session.toJSON(),false);
  const draft=await create();
  await assert.rejects(manager.models.Receipt.create({userId:draft.userId,applicationId:draft._id,kind:'submitted_simulated',documentHashes:[],workflowHash:'d'.repeat(64),expiresAt:draft.expiresAt}));
});
test('application deletion cascades documents and receipts inside a transaction',async()=>{
  const draft=await create(),id=draft._id.toString();
  await docs.createMetadata(owner,id,0,{name:'demo.pdf',mime:'application/pdf',size:12,sha256:'e'.repeat(64)});
  await manager.models.Receipt.create({userId:draft.userId,applicationId:draft._id,kind:'preparation',documentHashes:['e'.repeat(64)],workflowHash:'f'.repeat(64),expiresAt:draft.expiresAt});
  await assert.rejects(apps.delete(other,id,1),code('NOT_FOUND'));
  await assert.rejects(apps.delete(owner,id,0),code('STALE_REVISION'));
  await apps.delete(owner,id,1);
  assert.equal(await apps.get(owner,id),null);
  assert.equal(await manager.models.Document.countDocuments({applicationId:draft._id}),0);
  assert.equal(await manager.models.Receipt.countDocuments({applicationId:draft._id}),0);
});
test('Express reports real MongoDB connection, while business routes remain closed',async()=>{
  const app=createApp(readConfig({NODE_ENV:'test'}),{databaseHealth:()=>manager.health()});
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  const address=server.address();assert(address&&typeof address!=='string');
  try {
    const url='http://127.0.0.1:'+address.port;
    const health=apiHealthResponseSchema.parse(await (await fetch(url+'/api/health')).json());
    assert.equal(health.data.dependencies.database,'connected');
    assert.equal(health.data.dependencies.auth,'not_connected');
    assert.equal((await fetch(url+'/api/applications')).status,404);
  }finally{await new Promise<void>((resolve,reject)=>{server.close(e=>e?reject(e):resolve());server.closeAllConnections();});}
});
