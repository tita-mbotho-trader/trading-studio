import {createClient} from '@supabase/supabase-js'
// Read contract only. Never provide a service-role secret in browser config.
// Local technical prototype has no default credentials and makes no request on startup.
export function createReadClient(url:string,publishableKey:string,fetch?:typeof globalThis.fetch){
 if(!url.startsWith('https://')&&!url.startsWith('http://127.0.0.1:')&&!url.startsWith('http://localhost:'))throw Error('HTTPS or loopback endpoint required')
 let keyRole:string|null=null;try{keyRole=JSON.parse(atob(publishableKey.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).role}catch{}
 if(!publishableKey||(!publishableKey.startsWith('sb_publishable_')&&keyRole!=='anon'))throw Error('Publishable client key required')
 return createClient(url,publishableKey,{db:{schema:'api'},auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:fetch?{fetch}:undefined})
}
export async function readCompletedBars(client:ReturnType<typeof createReadClient>,args:{runId:string;datasetId:string;from:string;to:string;cutoff:string}){
 // Exact approved signature; no direct table read for as-of charting.
 return client.rpc('read_completed_bars',{p_run:args.runId,p_dataset:args.datasetId,p_from:args.from,p_to:args.to,p_cutoff:args.cutoff})
}

// Stage 07.3 contract: server derives the owner and hashes the ordered operation payload.
// Keep the same intent token, expected head and operations when retrying an uncertain result.
type Seq = string;
type ReviewState = 'draft'|'in_review'|'reviewed'|'reopened'|'retired';
type Base<K extends string,S=ReviewState> = {kind:K; id:string; prior_seq:Seq|null; state:S};
type Anchor = {price:string;time?:string};
export type ReviewOperation =
 | (Base<'week'> & {summary:string|null;preparation_status:'not_started'|'incomplete'|'complete'|'uncertain'})
 | (Base<'trade_review'> & {trade_id:string;setup_classification:'valid'|'invalid'|'uncertain'|'no_entry'|'unassessed';rationale?:string;strengths?:string;errors?:string})
 | (Base<'missed_opportunity'> & {observed_at:string;rationale:string})
 | (Base<'mentor_position'> & ({trade_review_id:string;missed_id?:never}|{missed_id:string;trade_review_id?:never}) & {side:'buy'|'sell';entry_at:string;entry:string;sl:string;tp:string;display_end:string;rationale?:string})
 | (Base<'drawing'> & {drawing_kind:'horizontal'|'trendline'|'rectangle'|'position_ref';layer:'owner_analysis'|'mentor_analysis'|'research';label?:string;style:{color?:string;width?:number};is_locked:boolean;is_hidden:boolean;anchors:Anchor[];position_id?:string;position_seq?:Seq})
 | (Base<'lesson','active'|'retired'> & {category:'technical'|'execution'|'risk'|'psychology'|'news'|'other';title:string;observation:string;classification:'good_practice'|'mistake'|'finding';improvement_action?:string});

export type ReviewCommitRequest={runId:string;weekId:string;expectedHead:Seq;intentToken:string;reason:string;operations:ReviewOperation[]};
export type ReviewCommitReceipt={committed_seq:Seq;head_seq:Seq;replayed:boolean;objects:{kind:ReviewOperation['kind'];id:string;seq:Seq}[]};
export function saveReviewCommit(client:ReturnType<typeof createReadClient>,request:ReviewCommitRequest){
 return client.rpc('save_review_commit',{p_run:request.runId,p_week:request.weekId,p_expected_head:request.expectedHead,p_intent_token:request.intentToken,p_reason:request.reason,p_operations:request.operations}).retry(false).returns<ReviewCommitReceipt>();
}
export type Checkpoint={saved_seq:Seq;stage_no:1|2|3|4|5|6|7;week_id:string;trade_review_id?:string;view_mode:'preparation'|'at_entry'|'comparison'|'retrospective';cutoff?:string;timeframe:'M30'|'H1'|'H4'|'D1'|'W1';visible_start?:string;visible_end?:string};
export type CheckpointReceipt={saved_seq:Seq;write_token:string;replayed:boolean};
export function saveCheckpoint(client:ReturnType<typeof createReadClient>,request:{runId:string;expectedWriteToken:string|null;writeToken:string;checkpoint:Checkpoint}){
 return client.rpc('save_checkpoint',{p_run:request.runId,p_expected_write_token:request.expectedWriteToken,p_write_token:request.writeToken,p_checkpoint:request.checkpoint}).retry(false).returns<CheckpointReceipt>();
}
