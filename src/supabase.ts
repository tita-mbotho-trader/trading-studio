import {createClient} from '@supabase/supabase-js'
// Read contract only. Never provide a service-role secret in browser config.
// Local technical prototype has no default credentials and makes no request on startup.
export function createReadClient(url:string,publishableKey:string,fetch?:typeof globalThis.fetch){
 if(!url.startsWith('https://')&&!url.startsWith('http://127.0.0.1:')&&!url.startsWith('http://localhost:'))throw Error('HTTPS or loopback endpoint required')
 if(!publishableKey||publishableKey.startsWith('sb_secret_'))throw Error('Publishable client key required')
 return createClient(url,publishableKey,{db:{schema:'api'},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:fetch?{fetch}:undefined})
}
export async function readCompletedBars(client:ReturnType<typeof createReadClient>,args:{runId:string;datasetId:string;from:string;to:string;cutoff:string}){
 // Exact approved signature; no direct table read for as-of charting.
 return client.rpc('read_completed_bars',{p_run:args.runId,p_dataset:args.datasetId,p_from:args.from,p_to:args.to,p_cutoff:args.cutoff})
}
