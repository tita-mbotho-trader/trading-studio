import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fixtures} from './import-fixtures.mjs';
import {digest,parseImportFiles} from '../server/import-worker.mjs';
export function metadata(adapter,files){
 return Object.entries(files).map(([role,bytes])=>({role,filename:role+(role==='report'&&adapter==='jforex-v1'?'.html':'.json'),mime:role==='report'&&adapter==='jforex-v1'?'text/html':'application/json',size:bytes.length,digest:digest(bytes)}));
}
export const draftSQL=(w,run,adapter)=>`insert into studio.backtest_run(workspace_id,run_id,project_id,strategy_version_id,instrument_spec_id,calendar_id,test_start,test_end,initial_balance,account_currency,risk_basis,risk_value,rr_reward,rr_risk,source_adapter,experiment_kind)
select workspace_id,'${run}',project_id,strategy_version_id,instrument_spec_id,calendar_id,'2026-06-01 00:00+00','2026-06-01 04:00+00',5000,'USD','percent',0.5,1,1,'${adapter}','original' from studio.backtest_run where workspace_id='${w}' order by created_at,run_id limit 1;`;
export async function sqlImportCases(db,w,other){
 const run=randomUUID(),run2=randomUUID(),run3=randomUUID(),intent=randomUUID(),adapter='jforex-v1';
 const files=fixtures(),desc=metadata(adapter,files),payload=parseImportFiles(adapter,0,files.chart,files.report);
 await db.exec('reset role;'+draftSQL(w,run,adapter)+draftSQL(w,run2,adapter)+draftSQL(w,run3,'mt5-v1'));
 const rpc=async(name,args,role='service_role')=>{
  await db.exec('reset role;set role '+role+';');
  try{return (await db.query('select api.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as result',args)).rows[0].result;}
  catch(e){console.error('import case',name,e.code,e.message,e.where??'');throw e;}
 };
 const begin=(r,i= randomUUID(),a=adapter,f=desc,owner=w)=>rpc('import_begin',[owner,r,i,a,0,JSON.stringify(f)]);
 const count=async(q,args=[])=>{await db.exec('reset role;');return (await db.query(q,args)).rows[0].n;};
 await assert.rejects(()=>rpc('import_begin',[w,run,intent,adapter,0,JSON.stringify(desc)],'authenticated'),e=>e.code==='42501');
 await assert.rejects(()=>begin(run,intent,adapter,desc,other),e=>e.code==='42501');
 const b=await begin(run,intent);assert.equal(b.state,'staging');assert.equal(b.batch_id,(await begin(run,intent)).batch_id);
 await assert.rejects(()=>begin(run),e=>e.code==='PT409');
 await assert.rejects(()=>begin(run,intent,adapter,desc.map(f=>({...f,digest:'e'.repeat(64)}))),e=>e.code==='PT409');
 await assert.rejects(()=>rpc('import_status',[other,b.batch_id]),e=>e.code==='42501');
 await assert.rejects(()=>rpc('import_commit',[w,b.batch_id,'e'.repeat(64)]),e=>e.code==='PT409');
 const broken=structuredClone(payload);broken.meta.chart.currency='ZAR';
 await assert.rejects(()=>rpc('import_validate',[w,b.batch_id,b.manifest_digest,JSON.stringify(broken)]),e=>e.code==='22023');
 const v=await rpc('import_validate',[w,b.batch_id,b.manifest_digest,JSON.stringify(payload)]);
 assert.equal(v.state,'validated');assert.equal(v.counts.trades,2);assert.equal(v.counts.positions,1);
 assert.equal(await count('select count(*)::int n from studio.actual_trade where run_id=$1',[run]),0);
 assert.equal(await count('select count(*)::int n from studio.run_dataset where run_id=$1',[run]),0);
 await assert.rejects(()=>rpc('import_commit',[w,b.batch_id,'0'.repeat(64)]),e=>e.code==='PT409');
 const c=await rpc('import_commit',[w,b.batch_id,v.counts.preview_digest]);assert.equal(c.state,'committed');
 assert.deepEqual(await rpc('import_commit',[w,b.batch_id,v.counts.preview_digest]),c);
 assert.equal(await count('select count(*)::int n from studio.actual_trade where run_id=$1',[run]),2);
 assert.equal(await count("select count(*)::int n from studio.actual_trade where run_id=$1 and entry_price=1.1 and summary_entry_price=1.1001",[run]),2);
 assert.equal(await count('select count(*)::int n from studio.market_bar m join studio.run_dataset d on m.workspace_id=d.workspace_id and m.dataset_id=d.dataset_id where d.run_id=$1',[run]),3);
 assert.equal(await count("select count(*)::int n from studio.coverage_interval c join studio.run_dataset d on c.workspace_id=d.workspace_id and c.dataset_id=d.dataset_id where d.run_id=$1 and classification='uncertain'",[run]),1);
 const b2=await begin(run2),v2=await rpc('import_validate',[w,b2.batch_id,b2.manifest_digest,JSON.stringify(payload)]);
 await rpc('import_commit',[w,b2.batch_id,v2.counts.preview_digest]);
 assert.equal(await count('select count(distinct dataset_id)::int n from studio.run_dataset where run_id in ($1,$2)',[run,run2]),1);
 const mf=fixtures('mt5-v1'),mb=await begin(run3,randomUUID(),'mt5-v1',metadata('mt5-v1',mf));
 assert.equal((await rpc('import_abort',[w,mb.batch_id])).state,'aborted');
 const mb2=await begin(run3,randomUUID(),'mt5-v1',metadata('mt5-v1',mf));
 const mv=await rpc('import_validate',[w,mb2.batch_id,mb2.manifest_digest,JSON.stringify(parseImportFiles('mt5-v1',0,mf.chart,mf.report))]);
 assert.equal((await rpc('import_commit',[w,mb2.batch_id,mv.counts.preview_digest])).state,'committed');
 assert.equal(await count('select count(*)::int n from studio.actual_trade where run_id=$1',[run3]),1);
 console.log('PASS import transaction: rehearsal rollback, isolated and idempotent commit, failed/aborted intent, original evidence, independent dataset reuse and MT5 exchange');
}
