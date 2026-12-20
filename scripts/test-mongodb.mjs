import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createServer} from 'node:net';
import {once} from 'node:events';
import mongoose from 'mongoose';
import {setTimeout as delay} from 'node:timers/promises';

const binary=process.env.MONGOD_BINARY||'mongod';
const temp=await mkdtemp(path.join(tmpdir(),'roopantar-mgtest-'));
const socket=createServer();
socket.listen(0,'127.0.0.1');
await once(socket,'listening');
const port=socket.address().port;
await new Promise(resolve=>socket.close(resolve));
let child;
let client;
try{
  child=spawn(binary,[
    '--dbpath',temp,'--port',String(port),'--bind_ip','127.0.0.1','--nounixsocket',
    '--replSet','roopantar_test','--logpath',path.join(temp,'mongod.log'),'--logappend'
  ],{stdio:['ignore','ignore','ignore']});
  let spawnError;
  child.once('error',err=>{spawnError=err});
  const direct='mongodb://127.0.0.1:'+port+'/?directConnection=true';
  for(let attempt=0;attempt<50;attempt++){
    if(spawnError)throw Error('Local mongod unavailable. Set MONGOD_BINARY to a compatible official MongoDB binary.');
    if(child.exitCode!==null)throw Error('Local mongod could not start in this environment.');
    try{
      client=new mongoose.mongo.MongoClient(direct,{serverSelectionTimeoutMS:500});
      await client.connect();
      await client.db('admin').command({ping:1});
      break;
    }catch{await client?.close();client=undefined;await delay(300);}
  }
  if(!client)throw Error('Test MongoDB did not respond.');
  await client.db('admin').command({replSetInitiate:{_id:'roopantar_test',members:[{_id:0,host:'127.0.0.1:'+port}]}});
  let ready=false;
  for(let attempt=0;attempt<70;attempt++){
    const hello=await client.db('admin').command({hello:1}).catch(()=>({}));
    if(hello.isWritablePrimary){ready=true;break;}
    await delay(250);
  }
  if(!ready)throw Error('Replica set did not elect a primary.');
  await client.close();client=undefined;
  const uri='mongodb://127.0.0.1:'+port+'/?replicaSet=roopantar_test';
  const test=spawn(process.execPath,['--import','tsx','--test','apps/api/integration/mongodb.test.ts'],{
    stdio:'inherit',env:{...process.env,ROOPANTAR_TEST_MONGODB_URI:uri}
  });
  const [code]=await once(test,'exit');
  process.exitCode=code??1;
}catch(error){
  // Never log a URI or driver trace.
  console.error('MongoDB integration harness failed:',error instanceof Error&&error.message.startsWith('Local mongod')?error.message:'isolated replica set could not be initialized.');
  process.exitCode=1;
}finally{
  await client?.close().catch(()=>{});
  if(child?.pid&&child.exitCode===null&&child.signalCode===null&&!child.killed){
    child.kill('SIGTERM');
    await Promise.race([once(child,'exit').catch(()=>{}),delay(5000)]);
    if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await once(child,'exit').catch(()=>{});}
  }
  await rm(temp,{recursive:true,force:true});
}
