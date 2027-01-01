import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile,unlink,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {digest,verifyBundle,manifestFilename,dumpFilename,objectFilename,privateWrite} from './recovery-bundle.mjs';
test('strict separate dump and file inventory: corruption, truncation, missing/extra files, schema mismatch, unsafe paths and symlinks fail closed',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'studio-recovery-test-'));
 try{
  const schema=digest('schema'),database=Buffer.from('synthetic SQL'),bytes=Buffer.from([0,254,9,23]);
  const object=objectFilename(0), path='10000000-0000-0000-0000-000000000001/20000000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000001';
  const m={format:'trading-studio-stage07-recovery-v1',schema_digest:schema,
   database:{file:dumpFilename,size:database.length,digest:digest(database)},
   tables:[...Array.from({length:99},(_,i)=>({table:'studio.t'+i,count:0,digest:digest('')})),...['auth.identities','auth.users'].map(table=>({table,count:0,digest:digest('')}))],
   objects:[{file:object,path,mime:'application/octet-stream',size:bytes.length,digest:digest(bytes)}]};
  await privateWrite(join(dir,manifestFilename),JSON.stringify(m));
  await privateWrite(join(dir,dumpFilename),database);await privateWrite(join(dir,object),bytes);
  assert.deepEqual((await verifyBundle(dir,schema)).objects[0].bytes,bytes);
  await assert.rejects(()=>verifyBundle(dir,digest('other schema')),/schema fingerprint/);
  await writeFile(join(dir,dumpFilename),Buffer.from('synthetic SQX'));await assert.rejects(()=>verifyBundle(dir,schema),/dump digest/);await writeFile(join(dir,dumpFilename),database);
  await writeFile(join(dir,object),Buffer.from([0,253,9,23]));await assert.rejects(()=>verifyBundle(dir,schema),/Object digest/);
  await writeFile(join(dir,object),bytes.subarray(0,2));await assert.rejects(()=>verifyBundle(dir,schema),/Object size/);
  await unlink(join(dir,object));await assert.rejects(()=>verifyBundle(dir,schema),/Missing or unexpected/);
  await symlink(dumpFilename,join(dir,object));await assert.rejects(()=>verifyBundle(dir,schema),/Invalid backup file/);
  await unlink(join(dir,object));await privateWrite(join(dir,object),bytes);
  await privateWrite(join(dir,'unexpected.bin'),'x');await assert.rejects(()=>verifyBundle(dir,schema),/Missing or unexpected/);await unlink(join(dir,'unexpected.bin'));
  await writeFile(join(dir,manifestFilename),JSON.stringify({...m,objects:[{...m.objects[0],file:'../unsafe'}]}));
  await assert.rejects(()=>verifyBundle(dir,schema),/object descriptor/);
  await writeFile(join(dir,manifestFilename),JSON.stringify({...m,objects:[{...m.objects[0],path:'../../escape'}]}));
  await assert.rejects(()=>verifyBundle(dir,schema),/object descriptor/);
  await writeFile(join(dir,manifestFilename),JSON.stringify(m));assert.deepEqual((await verifyBundle(dir,schema)).database,database);
 }finally{await rm(dir,{recursive:true,force:true})}
});
