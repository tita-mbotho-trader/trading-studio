import test from 'node:test';
import assert from 'node:assert/strict';
import {parseImport} from '../db/supabase/functions/_shared/import-parser.mjs';
import {createWorker,ImportError} from '../db/supabase/functions/_shared/import-worker.mjs';
import {createEdgeHandler} from '../db/supabase/functions/_shared/edge-handler.mjs';
import {parseImportFiles} from '../server/import-worker.mjs';
import {fixtures,chartFixture,reportFixture} from './import-fixtures.mjs';
const reference=(a,c,r)=>JSON.parse(JSON.stringify(parseImportFiles(a,0,c,r)));
for(const adapter of ['jforex-v1','mt5-v1'])test('portable '+adapter+' matches Python reference',()=>{
 const f=fixtures(adapter);assert.deepEqual(JSON.parse(JSON.stringify(parseImport(adapter,0,f.chart,f.report))),reference(adapter,f.chart,f.report));
});
test('portable parser retains numeric lexemes, exact anchors and omitted table tags',()=>{
 const chart=JSON.stringify(chartFixture()).replace('"1.1"','1.1234567890125'),report=reportFixture().replace('</td></tr></table>','</table>');
 const c=Buffer.from(chart),r=Buffer.from(report);assert.deepEqual(JSON.parse(JSON.stringify(parseImport('jforex-v1',0,c,r))),reference('jforex-v1',c,r));
});
test('portable parser compares exact prices and rejects duplicate decoded keys and dates',()=>{
 const f=fixtures();for(const invalid of [
 f.chart.toString().replace('"instrument":','"instr\\u0075ment":"EUR/USD","instrument":'),
 f.chart.toString().replace('"1.10000"','"1.10000000000001"'),
 ])assert.throws(()=>parseImport('jforex-v1',0,Buffer.from(invalid),f.report));
 assert.throws(()=>parseImport('jforex-v1',0,f.chart,Buffer.from(reportFixture().replace('2026-06-01 00:00:00','2026-02-30 00:00:00').replaceAll('2026-06-01 00:00:00','2026-02-30 00:00:00'))));
});
const origin='https://tita-mbotho-trader.github.io',url='https://example.supabase.co',publishableKey='sb_publishable_test';
test('handler public configuration, strict routes, CORS and bounds',async()=>{
 const calls=[],worker={stage:async(token,body)=>{calls.push([token,body]);return {ok:true}},status:async()=>{throw new ImportError('unauthenticated',401)}};
 const handler=createEdgeHandler({worker,url,publishableKey,publicOrigin:origin});
 const request=(action,init={})=>handler(new Request(url+'/functions/v1/studio-import/api/'+action,init));
 const good={origin,'Content-Type':'application/json',Authorization:'Bearer test'};
 let r=await request('config',{headers:{origin}});assert.deepEqual(await r.json(),{url,publishableKey});assert.equal(r.headers.get('access-control-allow-origin'),origin);
 assert.equal((await request('config',{headers:{origin:'https://evil.example'}})).status,403);
 assert.equal((await request('stage',{method:'OPTIONS',headers:{origin}})).status,204);
 assert.equal((await request('not-real')).status,404);
 assert.equal((await request('stage',{method:'POST',headers:{origin,'Content-Type':'application/json'},body:'{}'})).status,401);
 assert.equal((await request('stage',{method:'POST',headers:good,body:'x'.repeat(32769)})).status,413);
 assert.equal((await request('stage',{method:'POST',headers:good,body:'[]'})).status,400);
 r=await request('stage',{method:'POST',headers:good,body:'{"runId":"test"}'});assert.equal(r.status,200);assert.deepEqual(calls,[['test',{runId:'test'}]]);
 assert.equal((await request('status',{method:'POST',headers:good,body:'{}'})).status,401);
 assert.throws(()=>createEdgeHandler({worker,url,publishableKey:'sb_secret_test',publicOrigin:origin}));
});
test('shared worker authenticates and derives owner before privileged RPC, validates manifest bytes',async()=>{
 const f=fixtures(),sha=async data=>Buffer.from(await crypto.subtle.digest('SHA-256',data)).toString('hex'),calls=[];
 const files=await Promise.all(Object.entries(f).map(async ([role,raw])=>({role,path:role,size:raw.length,digest:await sha(raw)})));
 const admin={auth:{getUser:async token=>token==='valid'?{data:{user:{id:'verified-owner'}}}:{data:{},error:true}},rpc:(name,args)=>({retry:async()=>{calls.push([name,args]);return {data:name==='import_status'?{state:'staging',files,adapter:'jforex-v1',offset_minutes:0,manifest_digest:'manifest'}:{ok:true}}}}),storage:{from:()=>({download:async path=>({data:new Blob([f[path]])})})}};
 const worker=createWorker({url,serviceKey:'server',allowHosted:true,createClient:()=>admin,parseImport});
 await assert.rejects(worker.stage('forged',{runId:'run',p_owner:'fake'}),e=>e.status===401);
 assert.equal(calls.length,0);await worker.stage('valid',{runId:'run',p_owner:'injected'});assert.equal(calls[0][1].p_owner,'verified-owner');
 await worker.preview('valid','batch');assert.equal(calls.at(-1)[0],'import_validate');assert.equal(calls.at(-1)[1].p_owner,'verified-owner');
 files[0].digest='invalid';await assert.rejects(worker.preview('valid','batch'),/file_integrity_mismatch/);assert.equal(calls.at(-1)[0],'import_status');
});
