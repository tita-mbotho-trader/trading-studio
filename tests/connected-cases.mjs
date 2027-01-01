import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
export async function connectedSQLCases(db,as,w){
 await db.exec('reset role');
 const original=(await db.query("select * from studio.backtest_run where workspace_id=$1 and source_adapter='jforex-v1' and state='ready' limit 1",[w])).rows[0];
 assert(original);
 const id=randomUUID(),config={project_id:original.project_id,strategy_version_id:original.strategy_version_id,instrument_spec_id:original.instrument_spec_id,calendar_id:original.calendar_id,test_start:'2026-06-01T00:00:00.000Z',test_end:'2026-06-01T04:00:00.000Z',initial_balance:'5000',account_currency:'USD',risk_basis:'percent',risk_value:'0.5',rr_risk:'1',rr_reward:'1',source_adapter:'jforex-v1',experiment_kind:'independent_retest',predecessor_run_id:original.run_id};
 const create=async(who,p=config)=>{await as(who);return(await db.query('select api.create_draft_run($1,$2::jsonb) result',[id,JSON.stringify(p)])).rows[0].result};
 await assert.rejects(()=>create('anon'),e=>e.code==='42501');
 await assert.rejects(()=>create('b'),e=>e.code==='42501');
 assert.deepEqual(await create('a'),{state:'draft',run_id:id});assert.deepEqual(await create('a'),{state:'draft',run_id:id});
 await assert.rejects(()=>create('a',{...config,rr_reward:'2'}),e=>e.code==='PT409');
 await assert.rejects(()=>db.query('select api.prepare_review_weeks($1)',[id]),e=>e.code==='42501');
 await as('a');await assert.rejects(()=>db.query('update studio.backtest_run set risk_value=99 where run_id=$1',[id]),e=>e.code==='42501');
 // Existing published source has no weeks; prepare dedicated revision without changing original facts.
 const prep=async(who)=>{await as(who);return(await db.query('select api.prepare_review_weeks($1) result',[original.run_id])).rows[0].result};
 await assert.rejects(()=>prep('b'),e=>e.code==='42501');
 const first=await prep('a');assert.equal(first.head_seq,'1');assert.equal(first.week_count,1);assert.equal(first.replayed,false);
 const again=await prep('a');assert.equal(again.replayed,true);assert.equal(again.head_seq,'1');
 assert.equal((await db.query('select count(*)::int n from api.review_week where run_id=$1',[original.run_id])).rows[0].n,1);
 assert.equal((await db.query('select count(*)::int n from api.import_batch_status where target_run_id=$1',[original.run_id])).rows[0].n,1);
 await as('b');assert.equal((await db.query('select count(*)::int n from api.import_batch_status where target_run_id=$1',[original.run_id])).rows[0].n,0);
 console.log('PASS connected commands: owner catalog, retry identity, changed-config conflict, immutable run inputs, calendar preparation, scoped batch discovery');
}
