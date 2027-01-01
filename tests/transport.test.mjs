import test from 'node:test';import assert from 'node:assert/strict';
import {createReadClient,readCompletedBars} from '../src/supabase.ts';
test('actual Supabase JS client sends approved schema and named cutoff RPC args over a stubbed fetch',async()=>{
 let call;const fake=async(input,init)=>{const req=new Request(input,init);call={url:req.url,method:req.method,headers:req.headers,body:await req.json()};return new Response(JSON.stringify([{bar_start:'2026-01-26T12:00:00Z',open:'1.10000',close:'1.10020'}]),{status:200,headers:{'Content-Type':'application/json'}})}
 const client=createReadClient('https://fixture.invalid','sb_publishable_fixture_only',fake)
 const args={runId:'10000000-0000-0000-0000-000000000001',datasetId:'20000000-0000-0000-0000-000000000001',from:'2026-01-26T00:00:00Z',to:'2026-01-27T00:00:00Z',cutoff:'2026-01-26T13:00:00Z'}
 const r=await readCompletedBars(client,args);assert.equal(r.error,null);assert.equal(r.data[0].open,'1.10000');assert.equal(call.url,'https://fixture.invalid/rest/v1/rpc/read_completed_bars');assert.equal(call.method,'POST');assert.equal(call.headers.get('content-profile'),'api');assert.deepEqual(call.body,{p_run:args.runId,p_dataset:args.datasetId,p_from:args.from,p_to:args.to,p_cutoff:args.cutoff})
})
test('reject secret key and insecure remote URL locally',()=>{assert.throws(()=>createReadClient('https://fixture.invalid','sb_secret_dummy'));assert.throws(()=>createReadClient('http://fixture.invalid','sb_publishable_fixture'))})
test('guarded review save and checkpoint transport preserve exact revisions and retry identifiers',async()=>{
 const {saveReviewCommit,saveCheckpoint}=await import('../src/supabase.ts');
 const calls=[]; const fake=async(input,init)=>{
  const req=new Request(input,init);calls.push({url:req.url,method:req.method,schema:req.headers.get('content-profile'),body:await req.json()});
  return new Response(JSON.stringify({committed_seq:'9007199254740994',head_seq:'9007199254740994',saved_seq:'9007199254740994',replayed:false,objects:[]}),{status:200,headers:{'Content-Type':'application/json'}});
 };
 const client=createReadClient('https://fixture.invalid','sb_publishable_fixture_only',fake);
 const request={runId:'10000000-0000-0000-0000-000000000001',weekId:'20000000-0000-0000-0000-000000000001',expectedHead:'9007199254740993',intentToken:'30000000-0000-0000-0000-000000000001',reason:'fixture',operations:[{kind:'lesson',id:'40000000-0000-0000-0000-000000000001',prior_seq:null,state:'active',category:'technical',title:'fixture',observation:'fixture observation',classification:'finding'}]};
 assert.equal((await saveReviewCommit(client,request)).data.committed_seq,'9007199254740994');
 await saveReviewCommit(client,request);
 assert.deepEqual(calls[0],calls[1]);
 assert.deepEqual(calls[0],{url:'https://fixture.invalid/rest/v1/rpc/save_review_commit',method:'POST',schema:'api',body:{p_run:request.runId,p_week:request.weekId,p_expected_head:request.expectedHead,p_intent_token:request.intentToken,p_reason:request.reason,p_operations:request.operations}});
 const checkpoint={saved_seq:'9007199254740994',stage_no:3,week_id:request.weekId,view_mode:'retrospective',timeframe:'M30'};
 await saveCheckpoint(client,{runId:request.runId,expectedWriteToken:null,writeToken:request.intentToken,checkpoint});
 assert.deepEqual(calls[2],{url:'https://fixture.invalid/rest/v1/rpc/save_checkpoint',method:'POST',schema:'api',body:{p_run:request.runId,p_expected_write_token:null,p_write_token:request.intentToken,p_checkpoint:checkpoint}});
});
