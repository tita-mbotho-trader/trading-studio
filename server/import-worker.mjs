// Trusted server-only prototype. Never bundle this module or its service key into Vite.
import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {createWorker,ImportError} from '../db/supabase/functions/_shared/import-worker.mjs';
import {parseImport} from '../db/supabase/functions/_shared/import-parser.mjs';
const limit=10*1024*1024;
export const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
export {ImportError};
export function parseImportFiles(adapter,offsetMinutes,chart,report){
 if(!Buffer.isBuffer(chart)||!Buffer.isBuffer(report)||chart.length>limit||report.length>limit)throw new ImportError('invalid_file');
 const p=spawnSync('python3',[fileURLToPath(new URL('import_parser.py',import.meta.url))],{
  input:JSON.stringify({adapter,offset_minutes:offsetMinutes,chart:chart.toString('base64'),report:report.toString('base64')}),
  timeout:30000,maxBuffer:16*1024*1024,encoding:'utf8'});
 if(p.error||p.status!==0)throw new ImportError(p.status===2&&/^[a-zA-Z0-9_ ]{1,80}$/.test(p.stderr)?p.stderr:'parser_failed');
 try{return JSON.parse(p.stdout);}catch{throw new ImportError('parser_invalid_output');}
}
// Python parser above remains solely for migration parity tests.
export function createImportWorker(config){
 return createWorker({...config,createClient,parseImport});
}
