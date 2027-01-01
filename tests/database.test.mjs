const { PGlite } = await import(process.env.PGLITE_ENGINE === 'pg19' ? '@electric-sql/pglite' : '@electric-sql/pglite-pg17');
import { readFile, readdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {sqlImportCases} from './import-cases.mjs';
import {connectedSQLCases} from './connected-cases.mjs';
import { reviewCases, checkpointCases, independentSetup, RUN, WEEK } from './review-commit.cases.mjs';
const db = new PGlite();
const path = new URL('../db/supabase/', import.meta.url);
const boot = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create schema auth;
create schema storage;
create table auth.users (id uuid primary key, aud text, role text, email text);
create function auth.uid() returns uuid language sql stable as
$$select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),
 nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid$$;
grant usage on schema auth to anon,authenticated;
grant execute on function auth.uid() to anon,authenticated;
create table storage.buckets (id text primary key, name text, public boolean not null default false);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text not null, unique(bucket_id,name));
alter table storage.objects enable row level security;
grant usage on schema storage to authenticated;
grant select,insert on storage.objects to authenticated;
`;
let pass = 0;
try {
 await db.waitReady;
 console.log('PGlite engine:', (await db.query('select version()')).rows[0].version);
 await db.exec(boot);
 for (const f of (await readdir(new URL('migrations/',path))).sort()) {
  if(!f.endsWith('.sql')) continue;
  try { await db.exec(await readFile(new URL('migrations/'+f,path),'utf8')); }
  catch(e){ console.error('FAILED MIGRATION',f,e.message,e.code,e.detail??'',e.position??''); throw e; }
  console.log('PASS migration', f); pass++;
 }
 assert.equal(pass,12);
 const counts=(await db.query(`select
 (select count(*)::int from pg_tables where schemaname='studio') tables,
 (select count(*)::int from pg_tables where schemaname='studio' and rowsecurity) rls_tables,
 (select count(*)::int from pg_views where schemaname='api') views,
 (select count(*)::int from pg_constraint where contype='f' and connamespace='studio'::regnamespace and confrelid in (select oid from pg_class where relnamespace='studio'::regnamespace)) fks`)).rows[0];
 assert.equal(counts.tables,99); assert.equal(counts.rls_tables,99); assert.equal(counts.views,94); assert.equal(counts.fks,322);
 console.log('PASS catalog counts',counts);
 const s=await readFile(new URL('tests/smoke_design.sql',path),'utf8');
 try { await db.exec(s.replace(/^\\set.*$/gm,'')); }
 catch(e) { console.error('FAIL approved smoke script',e.message,e.code,e.detail??'',e.where??''); throw e; }
 console.log('PASS approved rollback smoke script: owner isolation, anonymous denial, immutable source grants, three duplicate-time executions, cross-run FK rejection, latest review sequence, cleaned counts, completed-bar cutoff, artifact checks.');
 assert.equal((await db.query('select count(*)::int as n from studio.workspace')).rows[0].n,0);
 console.log('PASS smoke fixture rollback');
 const probes=await db.query(`select
 count(*) filter(where not relrowsecurity)::int n,
 count(*) filter(where not relforcerowsecurity)::int nf
 from pg_class where relnamespace='studio'::regnamespace and relkind='r'`);
 assert.equal(probes.rows[0].n,0); assert.equal(probes.rows[0].nf,0);
 console.log('PASS all studio tables enable and force RLS');
 const w='10000000-0000-0000-0000-000000000001', other='10000000-0000-0000-0000-000000000002';
 const fixture=s.slice(s.indexOf('insert into auth.users'),s.indexOf('-- Authenticated checks;'));
 await db.exec('begin;'+fixture+'commit;');
 await db.exec(independentSetup(w));
 const as=async who=>{
  await db.exec('reset role;');
  await db.exec(who==='anon'?'set role anon;':'set role authenticated;');
  await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",[who==='anon'?'':who==='a'?w:other,JSON.stringify({sub:who==='a'?w:who==='b'?other:null,role:who==='anon'?'anon':'authenticated'})]);
 };
 const save=async(who,p)=>{await as(who);return(await db.query('select api.save_review_commit($1,$2,$3,$4,$5,$6::jsonb) result',[p.p_run,p.p_week,p.p_expected_head,p.p_intent_token,p.p_reason,JSON.stringify(p.p_operations)])).rows[0].result};
 const reject=async(who,p,code)=>{await assert.rejects(()=>save(who,p),err=>!code||err.code===code,code)};
 const read=async(view,run)=>{await as('a');return(await db.query('select * from api.'+view+' where run_id=$1',[run])).rows};
 const reviewChecks=await reviewCases({save,reject,read,reconnect:async()=>{await as('b');await as('a')}});
 assert.equal(reviewChecks,9);
 const saveCheckpoint=async(who,p)=>{await as(who);return(await db.query('select api.save_checkpoint($1,$2,$3,$4::jsonb) result',[p.p_run,p.p_expected_write_token,p.p_write_token,JSON.stringify(p.p_checkpoint)])).rows[0].result};
 await checkpointCases({save:saveCheckpoint,read,reject:async(who,p,code)=>assert.rejects(()=>saveCheckpoint(who,p),err=>!code||err.code===code,code),reconnect:async()=>{await as('b');await as('a')}});

 await as('a');
 await assert.rejects(()=>db.exec("update studio.drawing_version set label='modified'"),e=>e.code==='42501');
 assert.equal((await db.query("select pg_has_role('authenticated','studio_review_writer','MEMBER') as member")).rows[0].member,false);
 console.log('PASS browser roles cannot update versions or assume writer role');
 await as('a');
 const appHead=async()=> (await db.query('select head_seq from api.backtest_run where run_id=$1',[RUN])).rows[0].head_seq;
 const command=async(change,head,token=randomUUID())=>(await db.query('select api.save_application_change($1,$2,$3,$4::jsonb) result',[RUN,head,token,JSON.stringify(change)])).rows[0].result;
 const original=await read('actual_trade',RUN), cleaned=await read('cleaned_actual_trade',RUN);
 const target=cleaned[0].id, initial=await appHead(), token=randomUUID(), decision={kind:'decision',trade_id:target,disposition:'exclude',reason:'Synthetic exclusion'};
 await as('b');await assert.rejects(()=>command(decision,initial,token),e=>e.code==='42501');await as('a');
 const excluded=await command(decision,initial,token);assert.equal((await command(decision,initial,token)).replayed,true);
 await assert.rejects(()=>command({...decision,reason:'Different'},initial,token),e=>e.code==='22023');
 await assert.rejects(()=>command(decision,initial),e=>e.code==='PT409');
 assert.equal((await read('cleaned_actual_trade',RUN)).length,cleaned.length-1);
 await command({...decision,disposition:'include'},excluded.head_seq);
 assert.deepEqual(await read('actual_trade',RUN),original);
 assert.equal((await read('cleaned_actual_trade',RUN)).length,cleaned.length);
 const zone={kind:'zones',week_id:WEEK,reason:'Synthetic weekly levels',primary:[{price:'1.10',rationale:'low'},{price:'1.12',rationale:'high'}],midpoints:true};
 await command(zone,await appHead());const z=(await read('current_zone_set',RUN)).find(x=>x.method_version==='manual-midpoint-v1');
 assert(z);const lv=(await read('zone_level',RUN)).filter(x=>x.set_id===z.root_id&&x.set_seq===z.seq);assert.equal(lv.length,3);assert.equal(Number(lv.find(x=>x.tier==='secondary').price),1.11);
 await assert.rejects(async()=>command({...zone,primary:[zone.primary[1],zone.primary[0]]},await appHead()));
 assert.equal(await appHead(),z.seq);
 await command(zone,await appHead());assert.equal((await read('zone_level',RUN)).filter(x=>x.set_id===z.root_id).length,6);
 await command({kind:'scenario',title:'Synthetic TP study',selection:'cleaned',reason:'Compare outcomes separately'},await appHead());
 assert((await read('scenario_version',RUN)).some(x=>x.title==='Synthetic TP study'));
 const wh=(await db.query('select head_seq from api.workspace')).rows[0].head_seq;
 const ev={title:'Synthetic USD event',currency:'USD',scheduled_at:'2026-06-01T10:00:00Z',source_url:'https://example.org',note:'Synthetic only'};
 const nt=randomUUID();const saveNews=async()=>(await db.query('select api.save_news_event($1,$2,$3::jsonb) result',[wh,nt,JSON.stringify(ev)])).rows[0].result;
 await saveNews();assert.equal((await saveNews()).replayed,true);
 const event=(await db.query("select * from api.current_news_event where title='Synthetic USD event'")).rows[0];assert.equal(event.verification,'unverified');
 await command({kind:'exposure',trade_id:target,event_id:event.root_id,event_seq:event.seq,classification:'uncertain',reason:'Manual hypothesis'},await appHead());
 assert((await read('current_news_exposure',RUN)).some(x=>x.news_event_id===event.root_id));
 console.log('PASS Stage 08 commands: exclusion/reinclude, tenancy, idempotency/stale rollback, zones/revisions, baseline scenario, news and exposure');
 await sqlImportCases(db,w,other);
 await connectedSQLCases(db,as,w);
 console.log('LIMIT: synthetic SQL auth and storage stubs, not actual Supabase JWT verification, HTTP Storage or PostgREST; no live credentials; real Auth/Storage import, concurrency and restore require integration CI.');
} catch(e) { process.exitCode=1; console.error(String(e)); } finally { await db.close(); }
