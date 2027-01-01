// Trusted server-only prototype. Never bundle this module or its service key into Vite.
import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const bucket='backtest-studio-private';
const limit=10*1024*1024;
export const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
export class ImportError extends Error {
 constructor(code,status=422){super(code);this.code=code;this.status=status;}
}
export function parseImportFiles(adapter,offsetMinutes,chart,report){
 if(!Buffer.isBuffer(chart)||!Buffer.isBuffer(report)||chart.length>limit||report.length>limit)throw new ImportError('invalid_file');
 const p=spawnSync('python3',[fileURLToPath(new URL('import_parser.py',import.meta.url))],{
  input:JSON.stringify({adapter,offset_minutes:offsetMinutes,chart:chart.toString('base64'),report:report.toString('base64')}),
  timeout:30000,maxBuffer:16*1024*1024,encoding:'utf8'});
 if(p.error||p.status!==0)throw new ImportError(p.status===2&&/^[a-zA-Z0-9_ ]{1,80}$/.test(p.stderr)?p.stderr:'parser_failed');
 try{return JSON.parse(p.stdout);}catch{throw new ImportError('parser_invalid_output');}
}
export function createImportWorker({url,serviceKey,allowHosted=false}){
 const u=new URL(url),local=u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname);
 if((!local&&!(allowHosted&&u.protocol==='https:'))||u.username||u.password||u.pathname!=='/'||u.search||u.hash||!serviceKey)throw new Error('Invalid server-side service configuration');
 const admin=createClient(url,serviceKey,{db:{schema:'api'},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
 const owner=async token=>{
  if(typeof token!=='string'||!token)throw new ImportError('unauthenticated',401);
  const {data,error}=await admin.auth.getUser(token);
  if(error||!data.user?.id)throw new ImportError('unauthenticated',401);
  return data.user.id;
 };
 async function rpc(name,args){
  const {data,error}=await admin.rpc(name,args).retry(false);
  if(error)throw new ImportError(error.code==='PT409'?'import_conflict':error.code==='42501'?'unavailable':error.code==='22023'||error.code?.startsWith('23')?'invalid_import':'import_failed',error.code==='PT409'?409:error.code==='42501'?403:error.code==='22023'||error.code?.startsWith('23')?422:500);
  return data;
 }
 const status=(p_owner,p_batch)=>rpc('import_status',{p_owner,p_batch});
 return Object.freeze({
  async stage(token,{runId,intent,adapter,offsetMinutes,files}){
   return rpc('import_begin',{p_owner:await owner(token),p_run:runId,p_intent:intent,p_adapter:adapter,p_offset:offsetMinutes,p_files:files});
  },
  async status(token,batch){return status(await owner(token),batch);},
  async preview(token,batch){
   const p_owner=await owner(token);const s=await status(p_owner,batch);
   if(['validated','committed'].includes(s.state))return s;
   if(s.state!=='staging')throw new ImportError('import_conflict',409);
   const bytes={};
   for(const file of s.files){
    const {data,error}=await admin.storage.from(bucket).download(file.path);
    if(error||!data)throw new ImportError('file_missing');
    const raw=Buffer.from(await data.arrayBuffer());
    if(raw.length!==file.size||raw.length>limit||digest(raw)!==file.digest)throw new ImportError('file_integrity_mismatch');
    bytes[file.role]=raw;
   }
   const payload=parseImportFiles(s.adapter,s.offset_minutes,bytes.chart,bytes.report);
   return rpc('import_validate',{p_owner,p_batch:batch,p_manifest:s.manifest_digest,p_payload:payload});
  },
  async commit(token,batch,previewDigest){return rpc('import_commit',{p_owner:await owner(token),p_batch:batch,p_preview_digest:previewDigest});},
  async abort(token,batch){return rpc('import_abort',{p_owner:await owner(token),p_batch:batch});}
 });
}
