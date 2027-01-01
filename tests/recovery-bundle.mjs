// Local-only evidence integrity format for the Stage 07.4 disposable recovery drill.
// This is not a signed, encrypted production backup format.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {lstat,readFile,readdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

export const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const sha=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
const uuid='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const objectPath=new RegExp('^'+uuid+'/'+uuid+'/'+uuid+'$');
const tableName=/^(studio\.[a-z][a-z0-9_]*|auth\.(users|identities))$/;
const boundedSize=n=>Number.isSafeInteger(n)&&n>=0&&n<=16*1024*1024;
export const objectFilename=i=>'object-'+String(i+1).padStart(6,'0')+'.bin';
export const manifestFilename='manifest.json';
export const dumpFilename='studio-data.sql';
export async function privateWrite(file,bytes){await writeFile(file,bytes,{mode:0o600,flag:'wx'});}
async function regularFile(dir,name,max=16*1024*1024){
 const path=join(dir,name),stat=await lstat(path);
 assert(stat.isFile()&&!stat.isSymbolicLink()&&stat.size<=max,'Invalid backup file');
 return readFile(path);
}
export function validateManifest(m){
 assert(m&&m.format==='trading-studio-stage07-recovery-v1'&&sha(m.schema_digest),'Unsupported recovery manifest');
 assert(m.database&&m.database.file===dumpFilename&&sha(m.database.digest)&&boundedSize(m.database.size),'Invalid database descriptor');
 assert(Array.isArray(m.tables)&&m.tables.length===101,'Expected all 99 studio tables and two Auth tables');
 const names=new Set();
 for(const t of m.tables){
  assert(tableName.test(t.table)&&!names.has(t.table)&&Number.isSafeInteger(t.count)&&t.count>=0&&sha(t.digest),'Invalid table snapshot');
  names.add(t.table);
 }
 assert(names.has('auth.users')&&names.has('auth.identities'),'Auth snapshot absent');
 assert(Array.isArray(m.objects)&&m.objects.length<=1000,'Invalid object inventory');
 const paths=new Set();
 for(const [i,o] of m.objects.entries()){
  assert(o.file===objectFilename(i)&&objectPath.test(o.path)&&!paths.has(o.path)&&boundedSize(o.size)&&sha(o.digest),'Invalid or duplicate object descriptor');
  assert(typeof o.mime==='string'&&o.mime.length<=200&&/^[a-zA-Z0-9.+_-]+\/[a-zA-Z0-9.+_-]+$/.test(o.mime),'Invalid object MIME type');
  paths.add(o.path);
 }
 return m;
}
export async function verifyBundle(dir,expectedSchema){
 const info=await lstat(dir);assert(info.isDirectory()&&!info.isSymbolicLink(),'Invalid backup directory');
 const m=validateManifest(JSON.parse(await regularFile(dir,manifestFilename,512*1024)));
 assert.equal(m.schema_digest,expectedSchema,'Backup schema fingerprint mismatch');
 const expected=[manifestFilename,dumpFilename,...m.objects.map(o=>o.file)].sort();
 assert.deepEqual((await readdir(dir)).sort(),expected,'Missing or unexpected backup file');
 const db=await regularFile(dir,dumpFilename);
 assert.equal(db.length,m.database.size,'Database dump size mismatch');
 assert.equal(digest(db),m.database.digest,'Database dump digest mismatch');
 const objects=[];
 for(const o of m.objects){
  const bytes=await regularFile(dir,o.file);
  assert.equal(bytes.length,o.size,'Object size mismatch');
  assert.equal(digest(bytes),o.digest,'Object digest mismatch');
  objects.push({...o,bytes});
 }
 return {manifest:m,database:db,objects};
}
