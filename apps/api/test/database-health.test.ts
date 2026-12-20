import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseManager} from '../src/db/connection.js';
import {readConfig} from '../src/config.js';
import {portalSnapshotSchema,applicationInputSchema,documentMetadataSchema} from '../../../packages/contracts/src/domain.js';

test('Mongo configuration is optional, rejects unsupported schemes and system DB names',()=>{
  assert.equal(readConfig({}).MONGODB_URI,undefined);
  assert.equal(readConfig({MONGODB_URI:''}).MONGODB_URI,undefined);
  assert.equal(readConfig({MONGODB_URI:'mongodb+srv://cluster.example.test/roopantar'}).MONGODB_DB,'roopantar');
  assert.throws(()=>readConfig({MONGODB_URI:'https://cluster.example.test'}));
  assert.throws(()=>readConfig({MONGODB_DB:'admin'}));
});
test('database without URI is not connected and repositories cannot be accessed',async()=>{
  const db=new DatabaseManager({MONGODB_DB:'roopantar'});
  assert.equal(await db.start(),false);
  assert.equal(await db.health(),'not_connected');
  assert.throws(()=>db.models,/DATABASE_NOT_READY/);
  await db.close();
});
test('domain validators require consent and reject raw files and URL queries',()=>{
  assert.throws(()=>applicationInputSchema.parse({type:'scholarship',consentToStore:false}));
  assert.throws(()=>applicationInputSchema.parse({type:'scholarship',consentToStore:true,userId:'foreign'}));
  assert.throws(()=>documentMetadataSchema.parse({name:'../../data.pdf',mime:'application/pdf',size:20,sha256:'a'.repeat(64)}));
  assert.throws(()=>documentMetadataSchema.parse({name:'demo.pdf',mime:'application/pdf',size:20,sha256:'a'.repeat(64),rawBytes:'secret'}));
  assert.throws(()=>portalSnapshotSchema.parse({schemaVersion:1,snapshotId:'test',origin:'https://example.test',pathname:'/form?secret=1',formTitle:'Demo',fields:[],scannedAt:new Date().toISOString(),fingerprint:'a'.repeat(64)}));
});
