// Disposable, loopback-only application gateway. Service key never travels to browser.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createImportWorker,ImportError} from './import-worker.mjs';
const base='/trading-studio/',dist=resolve(fileURLToPath(new URL('../dist/',import.meta.url)));
const mime={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png'};
const role=key=>{try{return JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString()).role}catch{return null}};
export function createStudioServer({url,publishableKey,serviceKey,publicOrigin,gatewayOrigin}){
 const u=new URL(url),hosted=!!publicOrigin||!!gatewayOrigin;
 const exactHttps=value=>{const x=new URL(value);if(x.protocol!=='https:'||x.origin!==value||x.username||x.password)throw Error('Exact HTTPS origin required');return x.origin};
 if(hosted){publicOrigin=exactHttps(publicOrigin);gatewayOrigin=exactHttps(gatewayOrigin);}
 if((hosted?u.protocol!=='https:':u.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(u.hostname))||u.username||u.password||u.pathname!=='/'||u.search||u.hash||!(publishableKey?.startsWith('sb_publishable_')||role(publishableKey)==='anon')||publishableKey===serviceKey)throw Error('Local public client config required');
 const worker=createImportWorker({url,serviceKey,allowHosted:hosted});
 const server=createServer(async(req,res)=>{
  const reply=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data))};
  try{
   const origin=hosted?gatewayOrigin:'http://127.0.0.1:'+server.address().port;
   const allowedOrigin=hosted?publicOrigin:origin;
   if(req.headers.host!==new URL(origin).host||req.headers.origin&&req.headers.origin!==allowedOrigin)return reply(403,{error:'origin_denied'});
   if(hosted&&req.headers.origin===allowedOrigin){res.setHeader('Access-Control-Allow-Origin',allowedOrigin);res.setHeader('Vary','Origin');}
   if(hosted&&req.method==='OPTIONS'){if(req.headers.origin!==allowedOrigin)return reply(403,{error:'origin_denied'});res.writeHead(204,{'Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Max-Age':'600'});return res.end();}
   const p=new URL(req.url,origin);
   if(!p.pathname.startsWith(base))return reply(404,{error:'not_found'});
   const rel=p.pathname.slice(base.length);
   if(rel==='api/config'&&req.method==='GET')return reply(200,{url,publishableKey});
   if(rel.startsWith('api/')){
    if(req.method!=='POST'||req.headers['content-type']?.split(';')[0]!=='application/json')return reply(405,{error:'method_denied'});
    const token=req.headers.authorization?.match(/^Bearer ([^ ]+)$/)?.[1];
    if(!token)return reply(401,{error:'unauthenticated'});
    let total=0;const chunks=[];for await(const chunk of req){total+=chunk.length;if(total>32768)return reply(413,{error:'request_too_large'});chunks.push(chunk)}
    let body;try{body=JSON.parse(Buffer.concat(chunks).toString());if(!body||typeof body!=='object'||Array.isArray(body))throw Error()}catch{return reply(400,{error:'invalid_request'})}
    const action=rel.slice(4);
    if(action==='stage')return reply(200,await worker.stage(token,body));
    if(action==='status')return reply(200,await worker.status(token,body.batch));
    if(action==='preview')return reply(200,await worker.preview(token,body.batch));
    if(action==='commit')return reply(200,await worker.commit(token,body.batch,body.previewDigest));
    if(action==='abort')return reply(200,await worker.abort(token,body.batch));
    return reply(404,{error:'not_found'});
   }
   if(req.method!=='GET')return reply(405,{error:'method_denied'});
   const file=resolve(dist,rel||'index.html');if(!file.startsWith(dist+'/')||!mime[extname(file)])return reply(404,{error:'not_found'});
   const bytes=await readFile(file);res.writeHead(200,{'Content-Type':mime[extname(file)],'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});res.end(bytes);
  }catch(e){if(e instanceof ImportError)return reply(e.status,{error:e.code});if(e?.code==='ENOENT')return reply(404,{error:'not_found'});reply(500,{error:'request_failed'})}
 });
 return server;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const server=createStudioServer({url:process.env.API_URL,publishableKey:process.env.ANON_KEY,serviceKey:process.env.SERVICE_ROLE_KEY,publicOrigin:process.env.STUDIO_PUBLIC_ORIGIN,gatewayOrigin:process.env.STUDIO_GATEWAY_ORIGIN});
 server.listen(Number(process.env.STUDIO_PORT||4174),'127.0.0.1',()=>console.log('Connected prototype: http://127.0.0.1:'+server.address().port+base+'#/connected'));
}
