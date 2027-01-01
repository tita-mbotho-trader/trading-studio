import test from 'node:test';
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {createStudioServer} from '../server/studio-server.mjs';
const cfg={url:'https://fixture.invalid',publishableKey:'sb_publishable_synthetic',serviceKey:'sb_secret_synthetic',publicOrigin:'https://studio.example.invalid',gatewayOrigin:'https://gateway.example.invalid'};
test('hosted gateway rejects unsafe configuration',()=>{
 for(const x of [{...cfg,url:'http://fixture.invalid'},{...cfg,publicOrigin:'http://studio.example.invalid'},{...cfg,publicOrigin:undefined},{...cfg,gatewayOrigin:'https://gateway.example.invalid/path'},{...cfg,publishableKey:cfg.serviceKey},{...cfg,url:'https://user:pass@fixture.invalid'}]) assert.throws(()=>createStudioServer(x));
});
test('exact origin, host, CORS, public config and unauthenticated rejection',async()=>{
 const server=createStudioServer(cfg);await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const send=(path,method='GET',headers={},body)=>new Promise((resolve,reject)=>{
  const req=request({hostname:'127.0.0.1',port:server.address().port,path:'/trading-studio/'+path,method,headers:{Host:'gateway.example.invalid',Origin:cfg.publicOrigin,...headers}},res=>{let s='';res.on('data',b=>s+=b);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:s}))});req.on('error',reject);req.end(body);
 });
 try{
  const ok=await send('api/config');assert.equal(ok.status,200);assert.deepEqual(JSON.parse(ok.body),{url:cfg.url,publishableKey:cfg.publishableKey});assert(!ok.body.includes(cfg.serviceKey));assert.equal(ok.headers['access-control-allow-origin'],cfg.publicOrigin);assert.equal(ok.headers['access-control-allow-credentials'],undefined);
  assert.equal((await send('api/config','GET',{Origin:'https://evil.invalid'})).status,403);
  assert.equal((await send('api/config','GET',{Host:'evil.invalid'})).status,403);
  const cors=await send('api/status','OPTIONS');assert.equal(cors.status,204);assert.match(cors.headers['access-control-allow-headers'],/Authorization/);
  assert.equal((await send('api/status','POST',{'Content-Type':'application/json'},'{}')).status,401);
  assert.equal((await send('api/status','GET')).status,405);
  assert.equal((await send('api/status','POST',{'Content-Type':'text/plain'},'{}')).status,405);
 }finally{await new Promise(r=>server.close(r))}
});
