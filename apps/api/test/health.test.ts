import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { apiHealthResponseSchema, apiErrorSchema } from '../../../packages/contracts/src/api.js';

const config = readConfig({NODE_ENV:'test',WEB_ORIGIN:'http://localhost:5173'});
async function withServer(run:(url:string)=>Promise<void>,maxRequests?:number) {
  const server = createApp(config,{rateLimitRequests:maxRequests}).listen(0,'127.0.0.1');
  await once(server,'listening');
  const address=server.address();
  assert(address && typeof address!=='string');
  try {await run('http://127.0.0.1:'+address.port);}
  finally{await new Promise<void>((resolve,reject)=>{server.close(e=>e?reject(e):resolve());server.closeAllConnections();});}
}
test('environment configuration defaults and rejects invalid inputs', ()=>{
  assert.equal(readConfig({}).PORT,4000);
  assert.throws(()=>readConfig({PORT:'oops'}));
  assert.throws(()=>readConfig({WEB_ORIGIN:'https://example.test/foo'}));
  assert.throws(()=>readConfig({AI_MODE:'live'}));
});
test('GET health returns validated data and real request IDs without credentials', async()=>{
  await withServer(async url=>{
    const r=await fetch(url+'/api/health');
    assert.equal(r.status,200);
    assert.equal(r.headers.get('cache-control'),'no-store');
    assert.equal(r.headers.get('x-powered-by'),null);
    assert.equal(r.headers.get('x-content-type-options'),'nosniff');
    const data=apiHealthResponseSchema.parse(await r.json());
    assert.equal(data.data.runtime,'node-express');
    assert.equal(data.data.dependencies.database,'not_connected');
    assert.equal(data.data.dependencies.ai,'not_connected');
    assert.equal(data.requestId,r.headers.get('x-request-id'));
    const second=apiHealthResponseSchema.parse(await (await fetch(url+'/api/health')).json());
    assert.notEqual(data.requestId,second.requestId);
  });
});
test('health supports HEAD and rejects unsupported methods',async()=>{
  await withServer(async url=>{
    const head=await fetch(url+'/api/health',{method:'HEAD'});
    assert.equal(head.status,200);assert.equal(await head.text(),'');
    const post=await fetch(url+'/api/health',{method:'POST'});
    assert.equal(post.status,405);assert.equal(post.headers.get('allow'),'GET, HEAD');
    assert.equal(apiErrorSchema.parse(await post.json()).error.code,'METHOD_NOT_ALLOWED');
  });
});
test('unknown route uses shared error envelope',async()=>{
  await withServer(async url=>{
    const r=await fetch(url+'/api/not-built');
    assert.equal(r.status,404);
    const error=apiErrorSchema.parse(await r.json()).error;
    assert.equal(error.code,'NOT_FOUND');assert.equal(error.requestId,r.headers.get('x-request-id'));
  });
});
test('configured origin allowed; foreign origin rejected',async()=>{
  await withServer(async url=>{
    const ok=await fetch(url+'/api/health',{headers:{origin:config.WEB_ORIGIN}});
    assert.equal(ok.status,200);assert.equal(ok.headers.get('access-control-allow-origin'),config.WEB_ORIGIN);
    const no=await fetch(url+'/api/health',{headers:{origin:'https://untrusted.example'}});
    assert.equal(no.status,403);assert.equal(no.headers.get('access-control-allow-origin'),null);
    assert.equal(apiErrorSchema.parse(await no.json()).error.code,'ORIGIN_NOT_ALLOWED');
  });
});
test('unsafe JSON bodies return structured errors',async()=>{
  await withServer(async url=>{
    const bad=await fetch(url+'/api/health',{method:'POST',headers:{'content-type':'application/json'},body:'{'});
    assert.equal(bad.status,400);assert.equal(apiErrorSchema.parse(await bad.json()).error.code,'INVALID_REQUEST');
    const big=await fetch(url+'/api/health',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({data:'x'.repeat(70_000)})});
    assert.equal(big.status,413);assert.equal(apiErrorSchema.parse(await big.json()).error.code,'PAYLOAD_TOO_LARGE');
  });
});
test('per-client request limit produces a structured 429',async()=>{
  await withServer(async url=>{
    assert.equal((await fetch(url+'/api/health')).status,200);
    assert.equal((await fetch(url+'/api/health')).status,200);
    const r=await fetch(url+'/api/health');
    assert.equal(r.status,429);assert.equal(apiErrorSchema.parse(await r.json()).error.code,'RATE_LIMITED');
    assert.ok(r.headers.get('retry-after'));
  },2);
});
test('Node health reports database availability from the injected service',async()=>{
  const server=createApp(config,{databaseHealth:async()=> 'unavailable'}).listen(0,'127.0.0.1');
  await once(server,'listening');
  const address=server.address();
  assert(address&&typeof address!=='string');
  try{
    const r=await fetch('http://127.0.0.1:'+address.port+'/api/health');
    assert.equal(r.status,200);
    assert.equal(apiHealthResponseSchema.parse(await r.json()).data.dependencies.database,'unavailable');
  }finally{await new Promise<void>((resolve,reject)=>{server.close(e=>e?reject(e):resolve());server.closeAllConnections()});}
});

test('production refuses missing database configuration or implicit/non-HTTPS origin',()=>{
  assert.throws(()=>readConfig({NODE_ENV:'production',WEB_ORIGIN:'https://demo.example'}));
  assert.throws(()=>readConfig({NODE_ENV:'production',MONGODB_URI:'mongodb+srv://cluster.example.test/'}));
  assert.throws(()=>readConfig({NODE_ENV:'production',MONGODB_URI:'mongodb+srv://cluster.example.test/',WEB_ORIGIN:'http://demo.example'}));
  assert.equal(readConfig({NODE_ENV:'production',MONGODB_URI:'mongodb+srv://cluster.example.test/',WEB_ORIGIN:'https://demo.example'}).NODE_ENV,'production');
});

test('readiness returns 503 until the database is connected; HEAD works',async()=>{
  let database:'connecting'|'connected'|'unavailable'='connecting';
  const server=createApp(config,{databaseHealth:async()=>database,rateLimitRequests:1}).listen(0,'127.0.0.1');
  await once(server,'listening');
  const address=server.address();
  assert(address&&typeof address!=='string');
  const url='http://127.0.0.1:'+address.port+'/api/ready';
  try{
    const initial=await fetch(url);
    assert.equal(initial.status,503);
    assert.deepEqual(await initial.json(),{status:'not_ready',database:'connecting'});
    database='connected';
    const ready=await fetch(url);
    assert.equal(ready.status,200);
    assert.deepEqual(await ready.json(),{status:'ready',database:'connected'});
    assert.equal((await fetch(url,{method:'HEAD'})).status,200);
    database='unavailable';
    assert.equal((await fetch(url)).status,503);
    assert.equal((await fetch(url,{method:'POST'})).status,405);
  }finally{await new Promise<void>((resolve,reject)=>{server.close(e=>e?reject(e):resolve());server.closeAllConnections()});}
});
