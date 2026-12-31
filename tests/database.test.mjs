const { PGlite } = await import(process.env.PGLITE_ENGINE === 'pg19' ? '@electric-sql/pglite' : '@electric-sql/pglite-pg17');
import { readFile, readdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
const db = new PGlite();
const path = new URL('../db/supabase/', import.meta.url);
const boot = `
create role anon nologin;
create role authenticated nologin;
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
 assert.equal(pass,8);
 const counts=(await db.query(`select
 (select count(*)::int from pg_tables where schemaname='studio') tables,
 (select count(*)::int from pg_tables where schemaname='studio' and rowsecurity) rls_tables,
 (select count(*)::int from pg_views where schemaname='api') views,
 (select count(*)::int from pg_constraint where contype='f' and connamespace='studio'::regnamespace and confrelid in (select oid from pg_class where relnamespace='studio'::regnamespace)) fks`)).rows[0];
 assert.equal(counts.tables,99); assert.equal(counts.rls_tables,99); assert.equal(counts.views,93); assert.equal(counts.fks,322);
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
 console.log('LIMIT: synthetic SQL auth and storage stubs, not actual Supabase JWT verification, HTTP Storage or PostgREST; no live credentials; concurrency and write RPC remain pending.');
} catch(e) { process.exitCode=1; console.error(String(e)); } finally { await db.close(); }
