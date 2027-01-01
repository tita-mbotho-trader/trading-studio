// This runner is intentionally restricted to a disposable loopback Supabase stack.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { concurrencyCases } from './concurrency.integration.mjs';
import { captureRecovery } from './recovery-drill.mjs';
import { createClient } from '@supabase/supabase-js';
import { reviewCases, checkpointCases, independentSetup } from './review-commit.cases.mjs';

const { API_URL, DB_URL, ANON_KEY, SERVICE_ROLE_KEY } = process.env;
for (const value of [API_URL, DB_URL]) {
  assert(value, 'Missing local stack URL');
  assert(['localhost', '127.0.0.1', '[::1]'].includes(new URL(value).hostname), 'Non-loopback endpoint rejected');
}
assert(ANON_KEY && SERVICE_ROLE_KEY, 'Missing local stack keys');
const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, db: { schema: 'api' } };
const admin = createClient(API_URL, SERVICE_ROLE_KEY, options);
const anon = createClient(API_URL, ANON_KEY, options);
const sql = input => {
  const r = spawnSync('psql', ['-X', DB_URL, '-v', 'ON_ERROR_STOP=1', '-q'], { input, encoding: 'utf8' });
  assert.equal(r.status, 0, 'Local SQL test failed: ' + (r.stderr || r.error?.message || 'unknown'));
};
const get = async result => {
  const { data, error } = await result;
  assert(!error, error?.message);
  return data;
};
const deny = async result => {
  const { error } = await result;
  assert(error, 'Forbidden operation unexpectedly succeeded');
};

const smoke = await readFile(new URL('../db/supabase/tests/smoke_design.sql', import.meta.url), 'utf8');
sql(smoke);
console.log('PASS SQL smoke on real PostgreSQL/Supabase schemas');

// Create identities via Auth (not direct INSERT); no external email delivery.
async function identity(label) {
  const email = label + '-' + randomUUID() + '@example.com';
  const password = randomBytes(32).toString('hex');
  const { user } = await get(admin.auth.admin.createUser({ email, password, email_confirm: true }));
  const client = createClient(API_URL, ANON_KEY, options);
  const auth = await get(client.auth.signInWithPassword({ email, password }));
  assert.equal(auth.user.id, user.id);
  assert(auth.session.access_token);
  assert.match(user.id, /^[0-9a-f-]{36}$/i);
  return { id: user.id, client, email, password };
}

const a = await identity('fixture-a'), b = await identity('fixture-b');
console.log('PASS two real Auth identities and access tokens');
// Reuse the source SQL's synthetic fixture, preserving its referential constraints.
// The preceding direct-SQL Auth fixture rolled back; replace IDs with real Auth users.
const fixture = smoke.slice(smoke.indexOf('insert into studio.workspace'), smoke.indexOf('-- Authenticated checks;'))
  .replaceAll('10000000-0000-0000-0000-000000000001', a.id)
  .replaceAll('10000000-0000-0000-0000-000000000002', b.id);
sql('begin;\n' + fixture + '\ncommit;');

const run = '40000000-0000-0000-0000-000000000001';
const dataset = '60000000-0000-0000-0000-000000000001';
const readArgs = { p_run: run, p_dataset: dataset, p_from: '2026-06-01T00:00:00Z', p_to: '2026-06-02T00:00:00Z', p_cutoff: '2026-06-01T01:30:00Z' };
const projectA = await get(a.client.from('project').select('workspace_id'));
const projectB = await get(b.client.from('project').select('workspace_id'));
assert.deepEqual(projectA, [{ workspace_id: a.id }]);
assert.deepEqual(projectB, [{ workspace_id: b.id }]);
assert.equal((await get(a.client.from('actual_trade').select('id'))).length, 3);
assert.equal((await get(a.client.from('cleaned_actual_trade').select('id'))).length, 2);
assert.equal((await get(b.client.from('actual_trade').select('id'))).length, 0);
assert.equal((await get(a.client.from('current_review_week').select('state')))[0].state, 'reopened');
assert.equal((await get(a.client.rpc('read_completed_bars', readArgs))).length, 1);
await deny(b.client.rpc('read_completed_bars', readArgs));
await deny(anon.from('project').select('id'));
await deny(anon.rpc('read_completed_bars', readArgs));
await deny(a.client.from('actual_trade').update({ exit_price: '9' }).eq('run_id', run));
assert.equal((await get(a.client.from('actual_trade').select('id'))).length, 3);
console.log('PASS authenticated PostgREST read contract, tenant isolation, anonymous and direct-write denial');

// Register staged metadata through trusted local SQL; source import/finalize RPCs do not yet exist.
const batch = randomUUID(), artifact = randomUUID(), path = a.id + '/' + batch + '/' + artifact;
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const payloadBytes=Buffer.from('{}');
sql(`begin;
insert into studio.import_batch(workspace_id,id,intent_token,adapter,adapter_version,contract_version,manifest_digest,target_run_id,expected_counts)
values('${a.id}','${batch}',gen_random_uuid(),'fixture','v1','v1',repeat('c',64),'${run}','{}');
insert into studio.source_artifact(workspace_id,id,staging_batch_id,filename,kind,mime_type,size_bytes,digest,verification,object_path,format_version,state)
values('${a.id}','${artifact}','${batch}','fiction.json','chart','application/json',2,'${digest(payloadBytes)}','client_digest','${path}','v1','staged');
commit;`);
const bucket = 'backtest-studio-private';
const storageA = a.client.storage.from(bucket), storageB = b.client.storage.from(bucket);
const payload = new Blob([payloadBytes], { type: 'application/json' });
await deny(storageB.upload(path, payload));
await deny(storageA.upload(path + '-unregistered', payload));
await deny(anon.storage.from(bucket).upload(path, payload));
await get(storageA.upload(path, payload));
assert.equal(await (await get(storageA.download(path))).text(), '{}');
await deny(storageB.download(path));
await deny(anon.storage.from(bucket).download(path));
const publicResponse = await fetch(API_URL + '/storage/v1/object/public/' + bucket + '/' + path);
assert(!publicResponse.ok, 'Private object was accessible through the public route');
sql(`update studio.import_batch set state='committed',finalized_at=now() where workspace_id='${a.id}' and id='${batch}';
update studio.source_artifact set state='committed' where workspace_id='${a.id}' and id='${artifact}';`);
await deny(storageA.upload(path, payload, { upsert: true }));
console.log('PASS real private Storage: staged owner upload/read, unregistered/foreign/anonymous denial and committed overwrite denial');

// Real authenticated PostgREST writes (not privileged SQL). Only fixtures use admin SQL.
sql(independentSetup(a.id));
const byActor=actor=>actor==='a'?a.client:actor==='b'?b.client:anon;
const read=async(view,run)=>get(a.client.from(view).select('*').eq('run_id',run));
const reopen=async()=>{
  const fresh=createClient(API_URL,ANON_KEY,options);
  const auth=await get(fresh.auth.signInWithPassword({email:a.email,password:a.password}));
  assert.equal(auth.user.id,a.id);
  a.client=fresh;
};
const saver=name=>async(actor,params)=>get(byActor(actor).rpc(name,params).retry(false));
const rejecter=name=>async(actor,params,code)=>{
 const {error,status}=await byActor(actor).rpc(name,params).retry(false);
 assert(error,'Forbidden operation unexpectedly succeeded');
 if(code) assert.equal(error.code,code,error.message);
 if(code==='PT409') assert.equal(status,409,'Stale revision must return HTTP 409');
};
assert.equal(await reviewCases({save:saver('save_review_commit'),reject:rejecter('save_review_commit'),read,reconnect:reopen}),9);
await checkpointCases({save:saver('save_checkpoint'),reject:rejecter('save_checkpoint'),read,reconnect:reopen});
await deny(a.client.from('drawing_version').update({label:'invalid'}).eq('run_id',run));
await deny(a.client.from('run_checkpoint').delete().eq('run_id',run));
assert.equal((await get(b.client.from('run_checkpoint').select('run_id'))).length,0);
console.log('PASS review writes are only available through guarded RPCs; direct mutation denied');

// The rollback-only SQL smoke fixture uses placeholder bytes/digest. For the recovery
// drill, furnish that registered artifact with real synthetic binary data and the
// matching checksum through privileged fixture setup (not a client source mutation).
const fixturePath=a.id+'/50000000-0000-0000-0000-000000000001/50000000-0000-0000-0000-000000000002';
const fixtureBytes=Buffer.from([0,1,2,253,254,255,10,13]);
sql(`update studio.source_artifact set mime_type='application/octet-stream',size_bytes=${fixtureBytes.length},digest='${digest(fixtureBytes)}' where workspace_id='${a.id}' and id='50000000-0000-0000-0000-000000000002';`);
await get(admin.storage.from(bucket).upload(fixturePath,new Blob([fixtureBytes],{type:'application/octet-stream'}),{contentType:'application/octet-stream',upsert:false}));
assert.deepEqual(Buffer.from(await (await get(storageA.download(fixturePath))).arrayBuffer()),fixtureBytes);
const retry=await concurrencyCases({url:API_URL,key:ANON_KEY,options,owner:a,get,read});
if(process.env.STUDIO_DISPOSABLE_RECOVERY==='1') await captureRecovery({a,b,retry});
