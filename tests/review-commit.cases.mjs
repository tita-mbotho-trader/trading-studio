// Shared SQL and real HTTP acceptance cases. All identifiers and prices are fictional.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
export const RUN='40000000-0000-0000-0000-000000000001';
export const RUN2='40000000-0000-0000-0000-000000000002';
export const WEEK='80000000-0000-0000-0000-000000000001';
export const WEEK2='80000000-0000-0000-0000-000000000002';
const TRADE='70000000-0000-0000-0000-000000000001';
const at='2026-06-01T04:00:00Z', end='2026-06-01T12:00:00Z';
const make=(kind,id,state='draft',prior_seq=null)=>({kind,id,state,prior_seq});
const ids=()=>({review:randomUUID(),missed:randomUUID(),position:randomUUID(),missedPosition:randomUUID(),drawing:randomUUID(),ref:randomUUID(),lesson:randomUUID(),horizontal:randomUUID(),rect:randomUUID()});
export const independentSetup=w=>`
 begin;
 insert into studio.import_batch(workspace_id,id,intent_token,adapter,adapter_version,contract_version,manifest_digest,target_run_id,expected_counts,state,finalized_at)
 values('${w}','50000000-0000-0000-0000-000000000009',gen_random_uuid(),'fixture','v1','v1',repeat('c',64),'${RUN2}','{}','committed',now());
 insert into studio.review_week(workspace_id,run_id,id,week_start,week_end,week_index,created_seq)
 values('${w}','${RUN2}','${WEEK2}','2026-06-01','2026-06-08',1,1);
 insert into studio.review_week_version(workspace_id,run_id,root_id,seq,state,preparation_status,disclosure_class)
 values('${w}','${RUN2}','${WEEK2}',1,'draft','complete','retrospective');
 update studio.backtest_run set state='ready',published_batch_id='50000000-0000-0000-0000-000000000009',head_seq=1 where workspace_id='${w}' and run_id='${RUN2}';
 commit;`;
export async function reviewCases({save,read,reject,owner='a',reconnect=async()=>{},log=console.log}){
 let checks=0;
 const check=msg=>{checks++; log('PASS review commit: '+msg)};
 const x=ids();
 const lesson=(id=x.lesson,prior=null,observation='Synthetic observation')=>({...make('lesson',id,'active',prior),category:'technical',title:'Fixture lesson',observation,classification:'finding',improvement_action:'Check geometry'});
 const draw=(id=x.drawing,prior=null)=>({...make('drawing',id,'draft',prior),drawing_kind:'trendline',layer:'mentor_analysis',label:'Synthetic trend',style:{color:'#115599',width:2},is_locked:false,is_hidden:false,anchors:[{time:at,price:'1.10000'},{time:end,price:'1.10200'}]});
 const pos=(id,link)=>({...make('mentor_position',id),...link,side:'buy',entry_at:at,entry:'1.10000',sl:'1.09800',tp:'1.10400',display_end:end,rationale:'Synthetic candidate'});
 const operations=[
  {...make('week',WEEK,'in_review','10'),summary:'First persisted review',preparation_status:'complete'},
  {...make('trade_review',x.review),trade_id:TRADE,setup_classification:'valid',rationale:'Fixture assessment'},
  {...make('missed_opportunity',x.missed),observed_at:at,rationale:'Synthetic missed setup'},
  pos(x.position,{trade_review_id:x.review}),pos(x.missedPosition,{missed_id:x.missed}),
  draw(),
  {...draw(x.horizontal),drawing_kind:'horizontal',anchors:[{price:'1.10000'}]},
  {...draw(x.rect),drawing_kind:'rectangle'},
  {...draw(x.ref),drawing_kind:'position_ref',anchors:[],position_id:x.position,position_seq:'11'},
  lesson(),
 ];
 const args=(ops,over={})=>({p_run:RUN,p_week:WEEK,p_expected_head:'10',p_intent_token:randomUUID(),p_reason:'Synthetic review evidence',p_operations:ops,...over});
 const head=async(run=RUN)=>(await read('backtest_run',run)).find(r=>r.run_id===run).head_seq;
 const rows=async(view,id,run=RUN)=>(await read(view,run)).filter(r=>r.root_id===id||r.id===id||r.drawing_id===id);
 const counts=async()=>Promise.all(['review_commit','review_week_version','trade_review','trade_review_version','missed_opportunity','missed_opportunity_version','mentor_position','mentor_position_version','drawing','drawing_version','drawing_anchor','run_lesson','run_lesson_version','actual_trade','cleaned_actual_trade'].map(async t=>(await read(t,RUN)).length));
 const before=await counts();
 await reject('b',args(operations),'42501');
 await reject('anon',args(operations)); check('other tenant and anonymous denied');
 await reject(owner,args([]),'22023');
 await reject(owner,args([{...lesson(),workspace_id:randomUUID()}]),'22023');
 await reject(owner,args([lesson()],{p_expected_head:'9'}),'40001');
 await reject(owner,args([{...draw(),anchors:[{price:'1.1',time:at}]}]),'22023');
 assert.deepEqual(await counts(),before); assert.equal(await head(),'10'); check('empty, forged scope, stale base and malformed geometry cause no writes');
 // A failure late in the batch must roll back the earlier week, parent, commit, anchors and lesson inserts.
 const failure=args([...operations,{...draw(randomUUID()),anchors:[{time:end,price:'1.1'},{time:at,price:'1.2'}]}]);
 await reject(owner,failure,'22023');
 assert.deepEqual(await counts(),before); assert.equal(await head(),'10'); check('late failure rolls back entire multi-object transaction');
 const first=args(operations,{p_intent_token:failure.p_intent_token});
 const receipt=await save(owner,first);
 assert.equal(receipt.committed_seq,'11'); assert.equal(receipt.head_seq,'11'); assert.equal(receipt.replayed,false); assert.equal(receipt.objects.length,operations.length);
 assert.equal(await head(),'11');
 await reconnect();
 assert.equal((await rows('current_review_week',WEEK))[0].summary,'First persisted review');
 assert.equal((await rows('current_mentor_position',x.position))[0].entry_price,'1.100000000000');
 assert.equal((await rows('current_mentor_position',x.missedPosition))[0].outcome_status,'unassessed');
 assert.equal((await rows('drawing_anchor',x.drawing)).length,2);
 assert.equal((await rows('drawing_anchor',x.ref)).length,0);
 assert.equal((await rows('current_drawing',x.ref))[0].mentor_position_seq,'11');
 assert.equal((await rows('current_run_lesson',x.lesson))[0].observation,'Synthetic observation');
 assert.equal((await read('actual_trade',RUN)).length,3);
 assert.equal((await read('cleaned_actual_trade',RUN)).length,2);
 check('committed week, review, missed setup, mentor positions, drawing anchors and lesson survive a fresh client');
 const savedCounts=await counts();
 const retry=await save(owner,first);
 assert.equal(retry.replayed,true); assert.equal(retry.committed_seq,'11'); assert.deepEqual(retry.objects,receipt.objects);
 await reject(owner,{...first,p_reason:'changed request'},'22023');
 assert.deepEqual(await counts(),savedCounts); check('same intent retries return exact committed IDs; changed payload rejected');
 const nextArgs=(ops,over={})=>args(ops,{p_expected_head:'11',...over});
 await reject(owner,nextArgs([lesson(x.lesson,null,'overwriting without prior')]),'40001');
 await reject(owner,nextArgs([lesson(x.lesson,'11'),lesson(x.lesson,'11')]),'22023');
 await reject(owner,nextArgs([{...draw(),prior_seq:'11',style:{color:'url(https://fixture.invalid)'}}]),'22023');
 await reject(owner,nextArgs([{...draw(),prior_seq:'11',anchors:[{time:at,price:1.1},{time:end,price:'1.2'}]}]),'22023');
 await reject(owner,nextArgs([{...pos(x.position,{missed_id:x.missed}),prior_seq:'11'}]),'22023');
 await reject(owner,nextArgs([{...pos(x.position,{trade_review_id:x.review}),prior_seq:'11',sl:'1.11'}]),'22023');
 await reject(owner,nextArgs([{...draw(),prior_seq:'11',drawing_kind:'position_ref',anchors:[],position_id:x.position,position_seq:'99'}]),'22023');
 assert.equal(await head(),'11');assert.deepEqual(await counts(),savedCounts); check('object prior, immutable parent, decimal, position, reference and duplicate-root validation');
 const second=await save(owner,nextArgs([lesson(x.lesson,'11','Revised observation'),{...draw(x.drawing,'11'),anchors:[{time:at,price:'1.10100'},{time:end,price:'1.10300'}]}]));
 assert.equal(second.committed_seq,'12');
 assert.equal((await rows('run_lesson_version',x.lesson)).length,2);
 assert.equal((await rows('drawing_anchor',x.drawing)).length,4);
 assert.equal((await rows('current_run_lesson',x.lesson))[0].observation,'Revised observation');
 assert.equal((await rows('run_lesson_version',x.lesson)).find(v=>v.seq==='11').observation,'Synthetic observation');
 assert.equal((await rows('drawing_version',x.drawing)).find(v=>v.seq==='12').prior_object_seq,'11');
 const late=await save(owner,first);assert.equal(late.committed_seq,'11');assert.equal(late.head_seq,'12');check('append-only history and late retry after newer commit');
 assert.equal(await head(RUN2),'1');
 await reject(owner,args([lesson(randomUUID())],{p_run:RUN2,p_week:WEEK,p_expected_head:'1'}),'42501');
 await reject(owner,args([{...make('trade_review',randomUUID()),trade_id:TRADE,setup_classification:'valid'}],{p_run:RUN2,p_week:WEEK2,p_expected_head:'1'}),'22023');
 const retestLesson=randomUUID();
 const independent=await save(owner,args([lesson(retestLesson)],{p_run:RUN2,p_week:WEEK2,p_expected_head:'1'}));
 assert.equal(independent.committed_seq,'2'); assert.equal(await head(),'12');
 assert.equal((await rows('run_lesson_version',retestLesson,RUN)).length,0);
 assert.equal((await rows('run_lesson_version',x.lesson,RUN2)).length,0);
 check('independent ready run cannot reference another run and has its own revision sequence');
 const retirement=await save(owner,args([{...lesson(x.lesson,'12'),state:'retired'}],{p_expected_head:'12'}));
 await reject(owner,args([lesson(x.lesson,'13')],{p_expected_head:'13'}),'22023');
 assert.equal(retirement.committed_seq,'13');assert.equal((await rows('run_lesson_version',x.lesson)).length,3);
 check('retirement preserves history and does not permit accidental resurrection');
 return checks;
}

export async function checkpointCases({save,read,reject,reconnect=async()=>{}}) {
 const args={p_run:RUN,p_expected_write_token:null,p_write_token:randomUUID(),p_checkpoint:{saved_seq:'13',stage_no:4,week_id:WEEK,view_mode:'at_entry',timeframe:'H1',cutoff:at,visible_start:'2026-06-01T00:00:00Z',visible_end:at}};
 await reject('b',args,'42501'); await reject('anon',args);
 await reject('a',{...args,p_checkpoint:{...args.p_checkpoint,saved_seq:'99'}},'22023');
 await reject('a',{...args,p_checkpoint:{...args.p_checkpoint,visible_end:end}},'22023');
 await reject('a',{...args,p_checkpoint:{...args.p_checkpoint,week_id:WEEK2}},'22023');
 const r=await save('a',args);assert.equal(r.saved_seq,'13');assert.equal(r.replayed,false);
 await reconnect(); const stored=(await read('run_checkpoint',RUN))[0];assert.equal(stored.stage_no,4);assert.equal(stored.view_mode,'at_entry');assert.equal(stored.saved_seq,'13');
 assert.equal((await save('a',args)).replayed,true);
 await reject('a',{...args,p_checkpoint:{...args.p_checkpoint,timeframe:'H4'}},'22023');
 await reject('a',{...args,p_write_token:randomUUID()},'40001');
 const next={...args,p_expected_write_token:args.p_write_token,p_write_token:randomUUID(),p_checkpoint:{...args.p_checkpoint,timeframe:'M30'}};
 assert.equal((await save('a',next)).replayed,false);
 assert.equal((await read('run_checkpoint',RUN))[0].timeframe,'M30');
 assert.equal((await read('backtest_run',RUN))[0].head_seq,'13');
 assert.equal((await read('run_checkpoint',RUN2)).length,0);
 await reject('a',args,'40001');
 console.log('PASS checkpoint: ownership, scope, confirmed revision, cutoff, fresh-client resume, optimistic token/retry and no review-head advancement');
}
