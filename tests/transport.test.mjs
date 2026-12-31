import test from 'node:test';import assert from 'node:assert/strict';
import {createReadClient,readCompletedBars} from '../src/supabase.ts';
test('actual Supabase JS client sends approved schema and named cutoff RPC args over a stubbed fetch',async()=>{
 let call;const fake=async(input,init)=>{const req=new Request(input,init);call={url:req.url,method:req.method,headers:req.headers,body:await req.json()};return new Response(JSON.stringify([{bar_start:'2026-01-26T12:00:00Z',open:'1.10000',close:'1.10020'}]),{status:200,headers:{'Content-Type':'application/json'}})}
 const client=createReadClient('https://fixture.invalid','sb_publishable_fixture_only',fake)
 const args={runId:'10000000-0000-0000-0000-000000000001',datasetId:'20000000-0000-0000-0000-000000000001',from:'2026-01-26T00:00:00Z',to:'2026-01-27T00:00:00Z',cutoff:'2026-01-26T13:00:00Z'}
 const r=await readCompletedBars(client,args);assert.equal(r.error,null);assert.equal(r.data[0].open,'1.10000');assert.equal(call.url,'https://fixture.invalid/rest/v1/rpc/read_completed_bars');assert.equal(call.method,'POST');assert.equal(call.headers.get('content-profile'),'api');assert.deepEqual(call.body,{p_run:args.runId,p_dataset:args.datasetId,p_from:args.from,p_to:args.to,p_cutoff:args.cutoff})
})
test('reject secret key and insecure remote URL locally',()=>{assert.throws(()=>createReadClient('https://fixture.invalid','sb_secret_dummy'));assert.throws(()=>createReadClient('http://fixture.invalid','sb_publishable_fixture'))})
