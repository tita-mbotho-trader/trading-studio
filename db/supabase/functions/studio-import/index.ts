// Hosted entry point. JWT verification is performed by the worker on every protected action.
// The config route contains only the public URL and publishable key.
import {createClient} from '@supabase/supabase-js';
import {createWorker} from '../_shared/import-worker.mjs';
import {parseImport} from '../_shared/import-parser.mjs';
import {createEdgeHandler} from '../_shared/edge-handler.mjs';
const env=(name:string)=>Deno.env.get(name);
const key=(name:string,legacy:string)=>{
 const raw=env(name);
 if(raw){const keys=JSON.parse(raw);if(typeof keys.default==='string')return keys.default;}
 const fallback=env(legacy);if(!fallback)throw Error('Missing Supabase runtime key');return fallback;
};
const url=env('SUPABASE_URL');
const publicOrigin=env('STUDIO_PUBLIC_ORIGIN');
if(!url||!publicOrigin)throw Error('Missing deployment configuration');
const publishableKey=key('SUPABASE_PUBLISHABLE_KEYS','SUPABASE_ANON_KEY');
const serviceKey=key('SUPABASE_SECRET_KEYS','SUPABASE_SERVICE_ROLE_KEY');
if(serviceKey===publishableKey)throw Error('Distinct server and public keys required');
const worker=createWorker({url,serviceKey,allowHosted:true,createClient,parseImport});
Deno.serve(createEdgeHandler({worker,url,publishableKey,publicOrigin}));
