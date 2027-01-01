import {createReadClient,readCompletedBars,saveReviewCommit,saveCheckpoint,type ReviewCommitRequest,type Checkpoint} from './supabase'
import type {Bar,Drawing} from './domain'
export type Client=ReturnType<typeof createReadClient>
export type Row=Record<string,any>
export type Adapter='jforex-v1'|'mt5-v1'
export type FileRole='chart'|'report'
export type Descriptor={role:FileRole;filename:string;mime:string;size:number;digest:string}
export type Batch={batch_id:string;run_id:string;state:'staging'|'validated'|'committed'|'aborted';adapter:Adapter;files:(Descriptor&{path:string;id:string;verification:string})[];counts?:{bars:number;trades:number;drawings:number;positions:number;preview_digest:string};preview?:{warnings:string[];chart:Row;report:Row}}
export type RunConfig={project_id:string;strategy_version_id:string;instrument_spec_id:string;calendar_id:string;test_start:string;test_end:string;initial_balance:string;account_currency:string;risk_basis:'percent'|'fixed_money';risk_value:string;rr_risk:string;rr_reward:string;source_adapter:Adapter;experiment_kind:'original'|'independent_retest'|'rr_variant'|'reimport';predecessor_run_id?:string}
export const iso=(n:number)=>new Date(n*1000).toISOString()
export const seconds=(s:string)=>Date.parse(s)/1000
export function unwrap<T>(r:{data:T|null;error:any}):T{if(r.error||r.data===null)throw Error(r.error?.code==='PT409'?'Conflict: refresh confirmed data before creating a new change.':r.error?.message??'No result');return r.data}
const endpoint=(action:string)=>{
 const configured=(import.meta as ImportMeta & {env:Record<string,string|undefined>}).env.VITE_STUDIO_GATEWAY_URL;
 if(!configured)return new URL('api/'+action,document.baseURI).href;
 const url=new URL(configured);if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||!url.pathname.endsWith('/'))throw Error('Invalid HTTPS gateway URL');
 return new URL('api/'+action,url).href
}
export async function connectedClient(){const r=await fetch(endpoint('config'),{cache:'no-store'});if(!r.ok)throw Error('Connected gateway unavailable. Check the configured gateway.');const {url,publishableKey}=await r.json();return createReadClient(url,publishableKey)}
export const list=async(c:Client,view:string,run?:string,columns='*'):Promise<Row[]>=>{
 // Explicit pagination; never silently take the PostgREST default 1,000.
 const out:Row[]=[];for(let i=0;i<50;i++){let q=c.from(view).select(columns);if(run)q=q.eq(view==='import_batch_status'?'target_run_id':'run_id',run);
 // Only callers below supply view names. Stable unique tie-breaking keys.
 const k:Record<string,string[]>={backtest_run:['run_id'],project:['id'],strategy_version:['id'],instrument_spec_version:['id'],instrument:['id'],session_calendar_version:['id'],import_batch_status:['id'],run_dataset:['dataset_id','role'],review_week:['id'],actual_trade:['id'],cleaned_actual_trade:['id'],review_commit:['seq'],review_week_version:['root_id','seq'],review_decision_version:['root_id','seq'],drawing_version:['root_id','seq'],mentor_position_version:['root_id','seq'],trade_review_version:['root_id','seq'],missed_opportunity_version:['root_id','seq'],run_lesson_version:['root_id','seq'],zone_set_version:['root_id','seq'],news_exposure_version:['root_id','seq'],news_event_version:['root_id','seq'],review_decision:['id'],current_review_decision:['root_id'],current_news_event:['root_id'],news_exposure:['id'],current_news_exposure:['root_id'],research_scenario:['id'],workspace:['workspace_id'],zone_set:['id'],current_zone_set:['root_id'],zone_level:['set_id','set_seq','ordinal'],zone_evidence:['set_id','set_seq','level_key','id'],zone_set_dataset:['set_id','set_seq','dataset_id','dataset_role'],scenario_version:['root_id','seq'],analysis_baseline:['id'],baseline_dataset:['baseline_id','dataset_id','role'],source_drawing:['id'],source_drawing_anchor:['drawing_id','ordinal'],source_position_plan:['drawing_id'],drawing:['id'],current_drawing:['root_id'],drawing_anchor:['drawing_id','drawing_seq','ordinal'],mentor_position:['id'],current_mentor_position:['root_id'],trade_review:['id'],current_trade_review:['root_id'],missed_opportunity:['id'],current_missed_opportunity:['root_id'],run_lesson:['id'],current_run_lesson:['root_id'],current_review_week:['root_id'],run_checkpoint:['run_id']};
 if(!k[view])throw Error('Unsupported read');for(const col of k[view])q=q.order(col);
 const rows=unwrap(await q.range(i*500,i*500+499));out.push(...rows);if(rows.length<500)return out;
 }throw Error('Read exceeds prototype row limit; narrow the selection.')
}
export const applicationChange=async(c:Client,run:string,head:string,intent:string,change:Row)=>unwrap(await c.rpc('save_application_change',{p_run:run,p_expected_head:head,p_intent:intent,p_change:change}).retry(false))
export const newsChange=async(c:Client,head:string,intent:string,event:Row)=>unwrap(await c.rpc('save_news_event',{p_expected_head:head,p_intent:intent,p_event:event}).retry(false))
export const createDraft=async(c:Client,run:string,config:RunConfig)=>unwrap(await c.rpc('create_draft_run',{p_run:run,p_config:config}).retry(false))
export const prepareWeeks=async(c:Client,run:string)=>unwrap(await c.rpc('prepare_review_weeks',{p_run:run}).retry(false))
export const commitReview=async(c:Client,r:ReviewCommitRequest)=>unwrap(await saveReviewCommit(c,r))
export const checkpointReview=async(c:Client,r:{runId:string;expectedWriteToken:string|null;writeToken:string;checkpoint:Checkpoint})=>unwrap(await saveCheckpoint(c,r))
export async function gateway(c:Client,action:string,body:unknown):Promise<Batch>{
 const current=await c.auth.getSession();const session=current.data.session;if(current.error||!session)throw Error('Sign in first');
 const r=await fetch(endpoint(action),{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token},body:JSON.stringify(body),cache:'no-store'});const json=await r.json();if(!r.ok)throw Error(json.error??'Import request failed');return json
}
export async function describe(file:File,role:FileRole,adapter:Adapter):Promise<Descriptor>{
 if(!file.size||file.size>10*1024*1024)throw Error('File must be 1 byte to 10 MiB');
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('')
 return {role,filename:file.name,mime:role==='report'&&adapter==='jforex-v1'?'text/html':'application/json',size:file.size,digest}
}
export async function upload(c:Client,b:Batch,files:Partial<Record<FileRole,File>>){
 for(const d of b.files){const file=files[d.role];if(!file)continue;
  const actual=await describe(file,d.role,b.adapter);if(actual.digest!==d.digest||actual.size!==d.size)throw Error('Selected file differs from staged manifest');
  // No upsert; an existing immutable object must be validated by server.
  const result=await c.storage.from('backtest-studio-private').upload(d.path,file,{contentType:d.mime,upsert:false});
  if(result.error){const existing=await c.storage.from('backtest-studio-private').download(d.path);if(existing.error||!existing.data)throw Error('Upload failed: '+result.error.message);const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await existing.data.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('');if(hash!==d.digest||existing.data.size!==d.size)throw Error('Existing bytes mismatch; abort batch and stage again')}
 }
}
export async function barsFor(c:Client,run:string,dataset:string,from:number,to:number,cutoff:number):Promise<Bar[]>{
 if(to<=from||cutoff<=from)return [];
 const out:Bar[]=[];for(let s=from;s<to;s+=7*86400){const e=Math.min(to,s+7*86400);if(s>=cutoff)break;
 // One week of M30/H1 <= 336 rows; complete bars only, cutoff enforced by SQL.
 const data=unwrap(await readCompletedBars(c,{runId:run,datasetId:dataset,from:iso(s),to:iso(e),cutoff:iso(cutoff)})) as Row[];
 out.push(...data.map(x=>({start:seconds(x.bar_start),end:seconds(x.bar_end),knownAt:seconds(x.known_at),open:Number(x.open),high:Number(x.high),low:Number(x.low),close:Number(x.close),quality:'complete' as const})).filter(x=>x.end<=to&&x.end<=cutoff&&x.knownAt!<=cutoff));
 }return out
}
export function displayDrawings(run:string,week:Row,rows:Record<string,Row[]>):Drawing[]{
 const result:Drawing[]=[], at=seconds(week.week_start),end=seconds(week.week_end);
 const add=(id:string,layer:Drawing['layer'],kind:Drawing['kind'],anchors:Drawing['anchors'],extra:Partial<Drawing>={})=>{if(anchors.some(a=>!Number.isFinite(a.time)||!Number.isFinite(a.price)))return;result.push({id,layer,kind,anchors,run,week:week.week_index,availableAt:null,retrospective:true,...extra})}
 for(const root of (rows.zone_set??[]).filter(r=>r.week_id===week.id)){
  const v=(rows.current_zone_set??[]).find(r=>r.root_id===root.id);if(!v||v.state==='retired')continue;
  for(const level of (rows.zone_level??[]).filter(l=>l.set_id===root.id&&l.set_seq===v.seq))add(level.level_key,level.tier,'level',[{time:at,price:Number(level.price)}],{label:level.label??level.tier+' C-zone'});
 }
 for(const root of rows.drawing.filter(d=>d.week_id===week.id)){
  const v=rows.current_drawing.find(d=>d.root_id===root.id);if(!v||v.state==='retired'||v.is_hidden)continue;
  const anchors=rows.drawing_anchor.filter(a=>a.drawing_id===root.id&&a.drawing_seq===v.seq).sort((a,b)=>a.ordinal-b.ordinal).map(a=>({time:a.anchor_time?seconds(a.anchor_time):at,price:Number(a.price)}));
  if(v.kind==='horizontal'&&anchors.length===1){const label=v.label??'Level',layer=root.layer==='owner_analysis'&&label.startsWith('Primary C-zone: ')?'primary':root.layer==='owner_analysis'&&label.startsWith('Secondary C-zone: ')?'secondary':'draft';add(root.id,layer,'level',anchors,{label});}
  if(v.kind==='trendline'&&anchors.length===2)add(root.id,'draft','line',anchors,{label:v.label??'Trendline'});
 }
 const parentIds=new Set([...rows.trade_review,...rows.missed_opportunity].filter(x=>x.week_id===week.id).map(x=>x.id))
 for(const root of rows.mentor_position.filter(x=>parentIds.has(x.trade_review_id??x.missed_id))){
  const v=rows.current_mentor_position.find(x=>x.root_id===root.id);if(v&&v.state!=='retired')add(root.id,'mentor','position',[{time:seconds(v.entry_at),price:Number(v.entry_price)},{time:seconds(v.display_end),price:Number(v.entry_price)}],{sl:Number(v.sl_price),tp:Number(v.tp_price),label:'MENTOR '+v.side.toUpperCase()})
 }
 for(const d of rows.source_drawing){if(d.is_hidden||d.renderer_status!=='supported')continue;const plan=rows.source_position_plan.find(x=>x.drawing_id===d.id);
  if(plan?.geometry_valid){const start=seconds(plan.starts_at),finish=seconds(plan.ends_at);if(start<end&&finish>=at)add(d.id,'native','position',[{time:start,price:Number(plan.entry_price)},{time:finish,price:Number(plan.entry_price)}],{sl:Number(plan.sl_price),tp:Number(plan.tp_price),label:'PLAN '+plan.side.toUpperCase()});continue}
  const anchors=rows.source_drawing_anchor.filter(a=>a.drawing_id===d.id&&a.price!==null).sort((a,b)=>a.ordinal-b.ordinal).map(a=>({time:a.anchor_time?seconds(a.anchor_time):at,price:Number(a.price)}));
  if(d.kind==='HLINE'&&anchors.length)add(d.id,'native','level',[anchors[0]]);
  else if(['LINE','TREND','SHORT_LINE','LONG_LINE','RAY_LINE'].includes(d.kind)&&anchors.length===2&&Math.min(...anchors.map(a=>a.time))<end&&Math.max(...anchors.map(a=>a.time))>=at)add(d.id,'native','line',anchors);
 }
 return result;
}
