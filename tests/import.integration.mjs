// Runs only after the disposable restore drill. Never against a hosted instance.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createClient} from '@supabase/supabase-js';
import {createImportWorker} from '../server/import-worker.mjs';
import {fixtures} from './import-fixtures.mjs';
import {metadata,draftSQL} from './import-cases.mjs';
const {API_URL,DB_URL,ANON_KEY,SERVICE_ROLE_KEY,STUDIO_RECOVERY_DIR}=process.env;
assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(process.env.STUDIO_DISPOSABLE_RECOVERY,'1');
for(const url of [API_URL,DB_URL])assert(['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname));
const context=JSON.parse(await readFile(join(STUDIO_RECOVERY_DIR,'drill.json'),'utf8'));
const opts={db:{schema:'api'},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
async function signIn(who){
 const c=createClient(API_URL,ANON_KEY,opts);
 const {data,error}=await c.auth.signInWithPassword({email:who.email,password:who.password});
 assert(!error,'fixture sign-in failed');assert.equal(data.user.id,who.id);
 return {client:c,token:data.session.access_token,id:who.id};
}
const a=await signIn(context.a),b=await signIn(context.b),worker=createImportWorker({url:API_URL,serviceKey:SERVICE_ROLE_KEY});
const sql=q=>{
 const p=spawnSync('psql',['-X',DB_URL,'-v','ON_ERROR_STOP=1','-qAt'],{input:q,encoding:'utf8'});
 assert.equal(p.status,0,'Disposable SQL fixture error');return p.stdout.trim();
};
const store=u=>u.client.storage.from('backtest-studio-private');
const deny=async response=>assert((await response).error,'Forbidden operation unexpectedly succeeded');
const adapter='jforex-v1',f=fixtures(),desc=metadata(adapter,f),run=randomUUID(),intent=randomUUID();
sql(draftSQL(a.id,run,adapter));
const request={runId:run,intent,adapter,offsetMinutes:0,files:desc};
await assert.rejects(worker.stage('invalid',request),e=>e.status===401);
await assert.rejects(worker.stage(b.token,request),e=>e.status===403);
await deny(a.client.rpc('import_begin',{p_owner:a.id,p_run:run,p_intent:intent,p_adapter:adapter,p_offset:0,p_files:desc}).retry(false));
const first=await worker.stage(a.token,request);
await assert.rejects(worker.status(b.token,first.batch_id),e=>e.status===403);
await assert.rejects(worker.preview(a.token,first.batch_id),e=>e.code==='file_missing');
const chart=first.files.find(x=>x.role==='chart');
await deny(store(b).upload(chart.path,f.chart,{contentType:chart.mime}));
await deny(store(a).upload(a.id+'/'+randomUUID()+'/'+randomUUID(),f.chart,{contentType:chart.mime}));
const wrong=Buffer.from(f.chart);wrong[0]=32;
for(const file of first.files){
 const {error}=await store(a).upload(file.path,file.role==='chart'?wrong:f[file.role],{contentType:file.mime,upsert:false});assert(!error,'fixture upload failed');
}
await assert.rejects(worker.preview(a.token,first.batch_id),e=>e.code==='file_integrity_mismatch');
await deny(store(a).upload(chart.path,f.chart,{contentType:chart.mime,upsert:true}));
assert.equal((await worker.abort(a.token,first.batch_id)).state,'aborted');
const next=await worker.stage(a.token,{...request,intent:randomUUID()});
for(const file of next.files){
 const {error}=await store(a).upload(file.path,f[file.role],{contentType:file.mime,upsert:false});assert(!error,'fixture upload failed');
}
const v=await worker.preview(a.token,next.batch_id);
assert.equal(v.state,'validated');assert.equal(v.counts.bars,3);assert.equal(v.counts.trades,2);assert.equal(v.counts.drawings,3);assert.equal(v.counts.positions,1);
assert.equal(sql(`select count(*) from studio.actual_trade where run_id='${run}';`),'0');
assert.equal(sql(`select count(*) from studio.run_dataset where run_id='${run}';`),'0');
await assert.rejects(worker.commit(a.token,next.batch_id,'0'.repeat(64)),e=>e.status===409);
await assert.rejects(worker.commit(b.token,next.batch_id,v.counts.preview_digest),e=>e.status===403);
const commits=await Promise.all([worker.commit(a.token,next.batch_id,v.counts.preview_digest),worker.commit(a.token,next.batch_id,v.counts.preview_digest)]);
assert.equal(commits[0].state,'committed');assert.deepEqual(commits[0],commits[1]);
assert.equal(sql(`select count(*) from studio.actual_trade where run_id='${run}';`),'2');
assert.equal(sql(`select count(*) from studio.source_position_plan where run_id='${run}';`),'1');
assert.equal(sql(`select count(*) from studio.source_drawing where run_id='${run}' and renderer_status='unsupported';`),'1');
assert.equal(sql(`select count(*) from studio.run_dataset where run_id='${run}';`),'1');
const own=await a.client.from('actual_trade').select('*').eq('run_id',run);assert(!own.error);assert.equal(own.data.length,2);
const foreign=await b.client.from('actual_trade').select('*').eq('run_id',run);assert(!foreign.error);assert.equal(foreign.data.length,0);
await store(a).remove([next.files[0].path]);
const preserved=await store(a).download(next.files[0].path);assert(!preserved.error);assert.deepEqual(Buffer.from(await preserved.data.arrayBuffer()),f[next.files[0].role]);
console.log('PASS actual Supabase import: authenticated worker, owner-scoped immutable upload, integrity mismatch, preview rollback, concurrent commit/retry and published read isolation');
