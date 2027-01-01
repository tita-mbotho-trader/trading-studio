const { PGlite } = await import(process.env.PGLITE_ENGINE === 'pg19' ? '@electric-sql/pglite' : '@electric-sql/pglite-pg17');
import { readFile, readdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import {sqlImportCases} from './import-cases.mjs';
import {connectedSQLCases} from './connected-cases.mjs';
import { reviewCases, checkpointCases, independentSetup } from './review-commit.cases.mjs';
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
 assert.equal(pass,11);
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
 await sqlImportCases(db,w,other);
 await connectedSQLCases(db,as,w);
 console.log('LIMIT: synthetic SQL auth and storage stubs, not actual Supabase JWT verification, HTTP Storage or PostgREST; no live credentials; real Auth/Storage import, concurrency and restore require integration CI.');
} catch(e) { process.exitCode=1; console.error(String(e)); } finally { await db.close(); }
