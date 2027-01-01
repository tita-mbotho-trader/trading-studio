// Destructive restore is intentionally limited to the fresh disposable GitHub CI stack.
// No production credentials, linked projects, remote URLs, or uploaded backup artifacts.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdir,readFile,readdir,lstat,writeFile,unlink} from 'node:fs/promises';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createClient} from '@supabase/supabase-js';
import {digest,verifyBundle,objectFilename,dumpFilename,manifestFilename,privateWrite} from './recovery-bundle.mjs';
import {RUN,RUN2} from './review-commit.cases.mjs';

const bucket='backtest-studio-private', container='supabase_db_trading-studio-stage07';
const migrations=new URL('../db/supabase/migrations/',import.meta.url);
const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},db:{schema:'api'}};
const seedTable='studio.mentorship_stage_definition';

async function settings(){
 assert.equal(process.env.GITHUB_ACTIONS,'true','Recovery drill is CI-only');
 assert.equal(process.env.STUDIO_DISPOSABLE_RECOVERY,'1','Disposable recovery must be explicitly enabled');
 const {API_URL,DB_URL,ANON_KEY,SERVICE_ROLE_KEY,STUDIO_RECOVERY_DIR,RUNNER_TEMP}=process.env;
 const api=new URL(API_URL),db=new URL(DB_URL);
 assert(['127.0.0.1','localhost'].includes(api.hostname)&&api.port==='54321'&&api.protocol==='http:'&&api.pathname==='/'&&!api.username&&!api.password,'Unexpected local API');
 assert(['127.0.0.1','localhost'].includes(db.hostname)&&db.port==='54322'&&db.pathname==='/postgres'&&db.username==='postgres'&&['postgres:','postgresql:'].includes(db.protocol),'Unexpected local DB');
 assert(ANON_KEY&&SERVICE_ROLE_KEY,'Local stack keys absent');
 assert(STUDIO_RECOVERY_DIR&&RUNNER_TEMP&&isAbsolute(STUDIO_RECOVERY_DIR),'Private temporary directory required');
 const dir=resolve(STUDIO_RECOVERY_DIR),rel=relative(resolve(RUNNER_TEMP),dir);
 assert(rel&&rel!=='..'&&!rel.startsWith('../')&&!isAbsolute(rel),'Backup must remain inside runner temporary directory');
 const st=await lstat(dir);assert(st.isDirectory()&&!st.isSymbolicLink()&&(st.mode&0o077)===0,'Private non-symlink directory required');
 const env={...process.env,PGPASSWORD:decodeURIComponent(db.password)};
 // Same Postgres image/client version as the database. Explicit local Docker container only.
 const execute=(command,args,input,expectedSqlstate)=>{
  const r=spawnSync('docker',['exec','-i','-e','PGPASSWORD',container,command,'--host=127.0.0.1','--port=5432','--username=postgres','--dbname=postgres','--no-password',...args],{input,env,maxBuffer:24*1024*1024,timeout:120000});
  // Never surface raw SQL error context, dumps, auth secrets, or complete environment.
  if(expectedSqlstate){
   assert.notEqual(r.status,0,'Invalid database restoration unexpectedly succeeded');
   assert(new RegExp('ERROR:\\s+'+expectedSqlstate+'(?:[:\\s]|$)').test(r.stderr.toString('utf8')),'Unexpected database failure during rollback drill');
   return r.stdout;
  }
  if(r.status!==0){
   // Print only a bounded, sanitized first error line. Never print COPY context or dump content.
   const lines=r.stderr.toString('utf8').split('\n').filter(l=>/ERROR:|FATAL:|pg_dump: error:/.test(l));
   const safe=lines.find(l=>!(/password|secret|token|credential|authorization|key=|COPY .*line/i.test(l)));
   if(safe)console.error(safe.replace(/(?:postgres(?:ql)?|https?):\/\/[^\s]+/g,'[redacted-url]').replace(/'[^']*'/g,"'[redacted]'").slice(0,220));
  }
  assert.equal(r.status,0,command+' failed in disposable stack (exit '+r.status+', '+(r.error?.code??'no process error')+')');
  return r.stdout;
 };
 const sql=(q,expectedSqlstate)=>execute('psql',['-X','-A','-t','-q','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose'],q,expectedSqlstate).toString('utf8').trim();
 const query=q=>JSON.parse(sql("set timezone='UTC'; set datestyle='ISO, YMD'; set search_path=pg_catalog;\n"+q));
 const admin=createClient(API_URL,SERVICE_ROLE_KEY,options);
 const anon=createClient(API_URL,ANON_KEY,options);
 return {dir,bundle:join(dir,'bundle'),execute,sql,query,admin,anon,api:API_URL,key:ANON_KEY};
}
const get=async promise=>{const {data,error}=await promise;assert(!error,'Local API operation failed: '+(error?.code??error?.name??'unknown'));return data};
const deny=async promise=>{const {error}=await promise;assert(error,'Forbidden restored operation unexpectedly succeeded')};
async function migrationFingerprint(s){
 const files=(await readdir(migrations)).filter(f=>f.endsWith('.sql')).sort();
 assert.equal(files.length,12,'Expected approved twelve migrations');
 const versions=files.map(f=>f.split('_')[0]);
 const applied=s.query("select json_agg(version order by version) from supabase_migrations.schema_migrations;");
 assert.deepEqual(applied,versions,'Local database is not on the approved migration set');
 return digest(JSON.stringify(await Promise.all(files.map(async f=>[f,digest(await readFile(new URL(f,migrations)))]))));
}
function snapshot(s){
 const names=s.query("select json_agg('studio.'||tablename order by tablename) from pg_catalog.pg_tables where schemaname='studio';");
 assert.equal(names.length,99);names.push('auth.identities','auth.users');
 for(const t of names)assert(/^(studio\.[a-z][a-z0-9_]*|auth\.(identities|users))$/.test(t));
 // Exact row contents including original IDs, decimals, all historical revisions and anchors,
 // not just row totals. Bounded fixture-only aggregate; not a large-production-table algorithm.
 const parts=names.map(t=>"select json_build_object('table','"+t+"','count',count(*),'digest',encode(sha256(convert_to(coalesce(string_agg(to_jsonb(x)::text,E'\\n' order by to_jsonb(x)::text collate \"C\"),''),'UTF8')),'hex')) j from "+t+" x");
 return s.query('select json_agg(j order by j->>\'table\' collate "C") from ('+parts.join(' union all ')+') rows;');
}
function inventory(s){
 const refs=s.query("select coalesce(json_agg(json_build_object('path',object_path,'size',size_bytes,'digest',digest,'mime',mime_type) order by object_path collate \"C\"),'[]'::json) from studio.source_artifact where object_path is not null;");
 const objects=s.query("select coalesce(json_agg(name order by name collate \"C\"),'[]'::json) from storage.objects where bucket_id='backtest-studio-private';");
 assert.deepEqual(objects,refs.map(r=>r.path),'Missing or unregistered private file: backup refused');
 return refs;
}
function assertEmpty(s,tables,source){
 assert.equal(s.query("select count(*) from storage.buckets where id='backtest-studio-private' and not public;"),1);
 assert.equal(s.query("select count(*) from storage.objects where bucket_id='backtest-studio-private';"),0,'Restore target contains Storage objects');
 assert.equal(tables.length,101);
 for(const t of tables){
  if(t.table===seedTable){assert.deepEqual(t,source.find(x=>x.table===seedTable),'Migration reference rows differ');continue}
  assert.equal(t.count,0,'Restore target is not empty: '+t.table);
 }
}
function foreignKeys(s){
 const fks=s.query("select json_agg(json_build_object('table',r.relname,'name',c.conname,'definition',pg_get_constraintdef(c.oid,false),'validated',c.convalidated) order by r.relname collate \"C\",c.conname collate \"C\") from pg_constraint c join pg_class r on r.oid=c.conrelid where c.contype='f' and r.relnamespace='studio'::regnamespace;");
 assert(fks.length>=322&&fks.every(f=>f.validated),'Unexpected or unvalidated foreign keys');
 for(const f of fks)assert(/^[a-z][a-z0-9_]*$/.test(f.table)&&/^[a-z][a-z0-9_]*$/.test(f.name)&&f.definition.startsWith('FOREIGN KEY ('));
 return fks;
}
async function fileBytes(client,path){
 const b=await get(client.storage.from(bucket).download(path));return Buffer.from(await b.arrayBuffer());
}
async function signIn(s,who){
 const c=createClient(s.api,s.key,options);
 const {user}=await get(c.auth.signInWithPassword({email:who.email,password:who.password}));
 assert.equal(user.id,who.id,'Restored identity changed');
 return c;
}
export async function captureRecovery({a,b,retry}){
 const s=await settings(),schema=await migrationFingerprint(s);
 await mkdir(s.bundle,{mode:0o700});
 const before=snapshot(s),refs=inventory(s);
 assert.equal(before.find(t=>t.table==='auth.users').count,2,'Only synthetic Auth fixture accounts allowed');
 assert.equal(refs.length,2,'Two fixture files required to exercise real Storage backup');
 const db=s.execute('pg_dump',['--data-only','--no-owner','--no-privileges','--table=studio.*','--table=auth.users','--table=auth.identities','--exclude-table-data='+seedTable]);
 assert(db.length>1000,'Database dump unexpectedly small');
 await privateWrite(join(s.bundle,dumpFilename),db);
 const objects=[];
 for(const [i,r] of refs.entries()){
  const bytes=await fileBytes(s.admin,r.path);
  assert.equal(bytes.length,r.size,'Storage byte count differs from registered artifact');
  assert.equal(digest(bytes),r.digest,'Storage digest differs from registered artifact');
  const file=objectFilename(i);
  await privateWrite(join(s.bundle,file),bytes);
  objects.push({...r,file});
 }
 // Quiescent synthetic source: reject any state change across separate dump and file reads.
 assert.deepEqual(snapshot(s),before,'Source changed during backup');
 assert.deepEqual(inventory(s),refs,'Storage inventory changed during backup');
 const m={format:'trading-studio-stage07-recovery-v1',schema_digest:schema,database:{file:dumpFilename,digest:digest(db),size:db.length},tables:before,objects};
 await privateWrite(join(s.bundle,manifestFilename),JSON.stringify(m));
 // Separate private test-only login and retry context, never part of the recovery manifest.
 const credentials=({id,email,password})=>({id,email,password});
 await privateWrite(join(s.dir,'drill.json'),JSON.stringify({a:credentials(a),b:credentials(b),retry}));
 await verifyBundle(s.bundle,schema);
 console.log('PASS backup: all 99 application tables, two Auth tables, and both private object bytes captured and SHA-256 verified');
}
async function restoreRecovery(){
 const s=await settings(),schema=await migrationFingerprint(s);
 const bundle=await verifyBundle(s.bundle,schema);
 const expected=bundle.manifest.tables;
 assertEmpty(s,snapshot(s),expected);
 // Confirm a corrupted object and a missing object cannot reach the restore path.
 const sample=bundle.objects[0],samplePath=join(s.bundle,sample.file);
 const bad=Buffer.from(sample.bytes);assert(bad.length>0);bad[0]^=1;
 await writeFile(samplePath,bad);await assert.rejects(()=>verifyBundle(s.bundle,schema),/Object digest mismatch/);
 await unlink(samplePath);await assert.rejects(()=>verifyBundle(s.bundle,schema),/Missing or unexpected backup file/);
 await privateWrite(samplePath,sample.bytes);
 assertEmpty(s,snapshot(s),expected);
 const verified=await verifyBundle(s.bundle,schema);
 console.log('PASS restore preflight: fresh target; corrupted and missing files rejected before any database write');

 // The studio schema contains circular non-deferrable FKs. Restore into fresh migrations
 // in one transaction: remove only studio FK constraints, COPY, re-create AND validate all.
 // Constraints, RLS, policies, functions, and role grants otherwise come from migrations.
 // No replication-role bypass or disabling all triggers. The SQL dump is trusted local fixture output.
 const fks=foreignKeys(s);
 const drop=fks.map(f=>'alter table studio."'+f.table+'" drop constraint "'+f.name+'";').join('\n');
 const add=fks.map(f=>'alter table studio."'+f.table+'" add constraint "'+f.name+'" '+f.definition+';').join('\n');
 const prefix='begin;\n'+drop+'\n'+verified.database.toString('utf8')+'\n';
 const suffix=add+'\ncommit;\n';
 // Simulate an internally corrupt relationship despite a valid file. Revalidation
 // must fail and the entire restore (including Auth data and constraint DDL) roll back.
 s.sql(prefix+"update studio.actual_trade set run_id='00000000-0000-0000-0000-000000000009' where id='70000000-0000-0000-0000-000000000001';\n"+suffix,'23503');
 assertEmpty(s,snapshot(s),expected);
 assert.deepEqual(foreignKeys(s),fks,'Failed restore changed foreign key definitions');
 console.log('PASS restore rollback: invalid restored relationship rejected by FK validation; target remains empty');
 s.sql(prefix+suffix);
 assert.deepEqual(foreignKeys(s),fks,'Foreign key definitions changed on restore');
 assert.deepEqual(snapshot(s),expected,'Restored row counts or contents differ from backup');
 const security=s.query("select json_build_object('tables',count(*),'rls',count(*) filter(where relrowsecurity and relforcerowsecurity)) from pg_class where relnamespace='studio'::regnamespace and relkind='r';");
 assert.deepEqual(security,{tables:99,rls:99});
 console.log('PASS restore database: all 101 table fingerprints identical; all studio foreign keys validated and RLS enforced');

 // Restore files ONLY by trusted Storage API, never by copying storage.objects rows.
 for(const o of verified.objects){
  await get(s.admin.storage.from(bucket).upload(o.path,new Blob([o.bytes],{type:o.mime}),{contentType:o.mime,upsert:false}));
  const bytes=await fileBytes(s.admin,o.path);assert.deepEqual(bytes,o.bytes);
 }
 assert.deepEqual(inventory(s),verified.objects.map(({path,size,digest,mime})=>({path,size,digest,mime})));
 console.log('PASS restore private storage: exact bytes, original paths, registered digests and inventory');
 const context=JSON.parse(await readFile(join(s.dir,'drill.json'),'utf8'));
 const a=await signIn(s,context.a),b=await signIn(s,context.b);
 const read=async(client,table,run)=>get(client.from(table).select('*').eq('run_id',run));
 assert.equal((await get(a.from('project').select('id'))).length,1);
 assert.equal((await get(b.from('project').select('id'))).length,1);
 assert.equal((await read(a,'actual_trade',RUN)).length,3);
 assert.equal((await read(a,'cleaned_actual_trade',RUN)).length,2);
 assert.equal((await read(b,'actual_trade',RUN)).length,0);
 assert.equal((await read(a,'current_mentor_position',RUN)).length,2);
 assert.equal((await read(a,'drawing_anchor',RUN)).length,7);
 const cursor=(await read(a,'run_checkpoint',RUN))[0];assert(cursor&&cursor.write_token);
 assert.equal((await read(a,'run_checkpoint',RUN2)).length,0);
 assert.equal((await read(b,'run_checkpoint',RUN)).length,0);
 const receipt=await get(a.rpc('save_review_commit',context.retry.lostRequest).retry(false));
 assert.equal(receipt.replayed,true);assert.equal(receipt.committed_seq,context.retry.lostReceipt.committed_seq);assert.deepEqual(receipt.objects,context.retry.lostReceipt.objects);
 await deny(b.rpc('save_review_commit',context.retry.lostRequest).retry(false));
 await deny(s.anon.rpc('save_review_commit',context.retry.lostRequest).retry(false));
 await deny(a.from('actual_trade').update({exit_price:'9'}).eq('run_id',RUN));
 for(const o of verified.objects){
  assert.deepEqual(await fileBytes(a,o.path),o.bytes);
  await deny(b.storage.from(bucket).download(o.path));await deny(s.anon.storage.from(bucket).download(o.path));
  await deny(a.storage.from(bucket).upload(o.path,new Blob([o.bytes],{type:o.mime}),{upsert:true}));
  const response=await fetch(s.api+'/storage/v1/object/public/'+bucket+'/'+o.path);
  assert(!response.ok,'Restored private object exposed publicly');
 }
 console.log('PASS restored Auth, real API access isolation, historical mentor drawings, checkpoint, commit receipts and private-file permissions');
 assert.deepEqual(snapshot(s).filter(t=>t.table.startsWith('studio.')),expected.filter(t=>t.table.startsWith('studio.')),'Post-restore API checks changed persisted review data');
 console.log('PASS Stage 07.4 recovery drill: independent fresh stack and exact logical data/file recovery');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 assert.equal(process.argv[2],'restore','Use the explicit restore subcommand only');
 await restoreRecovery();
}
