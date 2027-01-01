// Request handling shared with Node tests; no raw errors, tokens or source contents in responses.
import {ImportError} from './import-worker.mjs';
const actions=new Set(['stage','status','preview','commit','abort']);
export function createEdgeHandler({worker,url,publishableKey,publicOrigin}){
 const origin=new URL(publicOrigin);
 if(origin.protocol!=='https:'||origin.origin!==publicOrigin||origin.username||origin.password)throw Error('Exact HTTPS frontend origin required');
 const api=new URL(url);
 if(api.protocol!=='https:'||api.origin!==url.replace(/\/$/,'')||api.username||api.password)throw Error('Invalid Supabase URL');
 const role=key=>{try{return JSON.parse(atob(key.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).role}catch{return null}};
 if(!publishableKey?.startsWith('sb_publishable_')&&role(publishableKey)!=='anon')throw Error('Public key required');
 return async req=>{
  const requestOrigin=req.headers.get('origin');
  const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Vary':'Origin'};
  if(requestOrigin===publicOrigin)headers['Access-Control-Allow-Origin']=publicOrigin;
  const reply=(status,data)=>new Response(JSON.stringify(data),{status,headers:{...headers,'Content-Type':'application/json; charset=utf-8'}});
  try{
   if(requestOrigin&&requestOrigin!==publicOrigin)return reply(403,{error:'origin_denied'});
   const path=new URL(req.url).pathname;
   const match=/^(?:\/functions\/v1)?\/studio-import\/api\/([a-z]+)$/.exec(path);
   if(!match)return reply(404,{error:'not_found'});
   const action=match[1];if(action!=='config'&&!actions.has(action))return reply(404,{error:'not_found'});
   if(req.method==='OPTIONS'){
    if(requestOrigin!==publicOrigin)return reply(403,{error:'origin_denied'});
    return new Response(null,{status:204,headers:{...headers,'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type, apikey','Access-Control-Max-Age':'600'}});
   }
   if(action==='config'&&req.method==='GET')return reply(200,{url,publishableKey});
   if(!actions.has(action)||req.method!=='POST'||req.headers.get('content-type')?.split(';')[0]!=='application/json')return reply(405,{error:'method_denied'});
   const token=req.headers.get('authorization')?.match(/^Bearer ([^ ]+)$/)?.[1];if(!token)return reply(401,{error:'unauthenticated'});
   if(!req.body)return reply(400,{error:'invalid_request'});
   let total=0;const chunks=[],reader=req.body.getReader();
   while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>32768){await reader.cancel();return reply(413,{error:'request_too_large'})}chunks.push(value)}
   const raw=new Uint8Array(total);let offset=0;for(const chunk of chunks){raw.set(chunk,offset);offset+=chunk.length}
   let body;try{body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));if(!body||typeof body!=='object'||Array.isArray(body))throw Error()}catch{return reply(400,{error:'invalid_request'})}
   // Worker verifies the user with Supabase Auth and derives owner from the verified JWT.
   if(action==='stage')return reply(200,await worker.stage(token,body));
   if(action==='commit')return reply(200,await worker.commit(token,body.batch,body.previewDigest));
   return reply(200,await worker[action](token,body.batch));
  }catch(e){if(e instanceof ImportError)return reply(e.status,{error:e.code});return reply(500,{error:'request_failed'})}
 };
}
