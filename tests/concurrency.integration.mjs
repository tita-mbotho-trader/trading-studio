// Real HTTP concurrency and network-fault acceptance, using only synthetic local fixtures.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {RUN,RUN2,WEEK,WEEK2} from './review-commit.cases.mjs';

export async function concurrencyCases({url,key,options,owner,get,read}) {
 const connect=async(fetch)=>{
  const client=createClient(url,key,{...options,...(fetch?{global:{fetch}}:{})});
  const auth=await get(client.auth.signInWithPassword({email:owner.email,password:owner.password}));
  assert.equal(auth.user.id,owner.id);
  return client;
 };
 const clients=await Promise.all(Array.from({length:8},()=>connect()));
 const call=(client,name,p)=>client.rpc(name,p).retry(false);
 const save=(client,p)=>call(client,'save_review_commit',p);
 const checkpoint=(client,p)=>call(client,'save_checkpoint',p);
 const head=async(run=RUN)=>(await read('backtest_run',run))[0].head_seq;
 const inc=(s,n=1)=>String(BigInt(s)+BigInt(n));
 const lesson=(id=randomUUID(),prior_seq=null,observation='Concurrency fixture')=>({kind:'lesson',id,prior_seq,state:'active',category:'technical',title:'Concurrent review',observation,classification:'finding'});
 const request=(h,op=lesson(),run=RUN,week=WEEK)=>({p_run:run,p_week:week,p_expected_head:h,p_intent_token:randomUUID(),p_reason:'Concurrent synthetic review',p_operations:[op]});
 const success=r=>{assert(!r.error,r.error?.message);return r.data};
 const conflict=r=>{assert.equal(r.status,409);assert.equal(r.error?.code,'PT409')};
 const commits=async(run=RUN)=>await read('review_commit',run);
 const versions=async(id,run=RUN)=>(await read('run_lesson_version',run)).filter(r=>r.root_id===id);
 let h=await head(), before=(await commits()).length;

 // Eight distinct writers observe the same revision. Exactly one may advance it.
 const requests=clients.map(()=>request(h));
 const responses=await Promise.all(clients.map((c,i)=>save(c,requests[i])));
 const winners=responses.map((r,i)=>({r,i})).filter(({r})=>!r.error);
 assert.equal(winners.length,1);
 responses.filter(r=>r.error).forEach(conflict);
 const winner=winners[0], winnerId=requests[winner.i].p_operations[0].id;
 assert.equal(success(winner.r).committed_seq,inc(h));
 assert.equal(await head(),inc(h));assert.equal((await commits()).length,before+1);
 for (const [i,p] of requests.entries()) assert.equal((await versions(p.p_operations[0].id)).length,i===winner.i?1:0);
 console.log('PASS concurrency: eight different simultaneous saves, one winner, seven explicit conflicts, no orphan revisions');

 // A rejected draft can be consciously rebased with a NEW intent, preserving both edits.
 const loser=requests.find((_,i)=>i!==winner.i), rebased={...loser,p_expected_head:await head(),p_intent_token:randomUUID()};
 assert.equal(success(await save(clients[1],rebased)).replayed,false);
 assert.equal((await versions(winnerId)).length,1);
 assert.equal((await versions(loser.p_operations[0].id)).length,1);
 // Edit the same existing root from two devices; never silently overwrite.
 h=await head();
 const original=(await versions(winnerId))[0].seq;
 const updates=[request(h,lesson(winnerId,original,'Device one')),request(h,lesson(winnerId,original,'Device two'))];
 const edits=await Promise.all(updates.map((p,i)=>save(clients[i],p)));
 assert.equal(edits.filter(r=>!r.error).length,1);edits.filter(r=>r.error).forEach(conflict);
 assert.equal((await versions(winnerId)).length,2);
 const stale=request(await head(),lesson(winnerId,original,'Old draft'));
 conflict(await save(clients[0],stale));assert.equal((await versions(winnerId)).length,2);
 console.log('PASS concurrency: deliberate rebase and competing edits preserve complete root history');

 // Exact intent retry across eight connections is safe even when submitted in parallel.
 h=await head();before=(await commits()).length;
 const same=request(h), copies=await Promise.all(clients.map(c=>save(c,same)));
 const receipts=copies.map(success);
 assert.equal(receipts.filter(r=>!r.replayed).length,1);
 assert.equal(receipts.filter(r=>r.replayed).length,7);
 for(const r of receipts){assert.equal(r.committed_seq,inc(h));assert.deepEqual(r.objects,receipts[0].objects)}
 assert.equal(await head(),inc(h));assert.equal((await commits()).length,before+1);
 assert.equal((await versions(same.p_operations[0].id)).length,1);
 h=await head();
 const collision=request(h);
 const changed={...collision,p_operations:[lesson()]};
 const collisions=await Promise.all([save(clients[0],collision),save(clients[1],changed)]);
 assert.equal(collisions.filter(r=>!r.error).length,1);
 assert.equal(collisions.find(r=>r.error).error.code,'22023');
 assert.equal(await head(),inc(h));
 assert.equal((await versions(collision.p_operations[0].id)).length+(await versions(changed.p_operations[0].id)).length,1);
 console.log('PASS concurrency: simultaneous matching intent replays commit once; mismatched intent rejected');

 // Separate runs have independent heads, even with same owner.
 const mainHead=await head(),otherHead=await head(RUN2);
 const pair=await Promise.all([save(clients[0],request(mainHead)),save(clients[1],request(otherHead,lesson(),RUN2,WEEK2))]);
 assert.equal(success(pair[0]).committed_seq,inc(mainHead));assert.equal(success(pair[1]).committed_seq,inc(otherHead));
 assert.equal(await head(),inc(mainHead));assert.equal(await head(RUN2),inc(otherHead));
 console.log('PASS concurrency: independent runs save concurrently with separate sequences');

 // Race the checkpoint token; review commits do not advance the checkpoint.
 h=await head();
 const stored=(await read('run_checkpoint',RUN))[0];
 const cursor=(token,tf='H1')=>({p_run:RUN,p_expected_write_token:stored.write_token,p_write_token:token,p_checkpoint:{saved_seq:h,stage_no:4,week_id:WEEK,view_mode:'retrospective',timeframe:tf}});
 const cursors=[cursor(randomUUID(),'M30'),cursor(randomUUID(),'H4')];
 const race=await Promise.all(cursors.map((p,i)=>checkpoint(clients[i],p)));
 assert.equal(race.filter(r=>!r.error).length,1);race.filter(r=>r.error).forEach(conflict);
 const kept=cursors[race.findIndex(r=>!r.error)];
 assert.equal((await read('run_checkpoint',RUN))[0].write_token,kept.p_write_token);
 assert.equal(success(await checkpoint(clients[3],kept)).replayed,true);
 assert.equal(await head(),h);
 const next={...kept,p_expected_write_token:kept.p_write_token,p_write_token:randomUUID()};
 const checkpointRetries=(await Promise.all(clients.map(c=>checkpoint(c,next)))).map(success);
 assert.equal(checkpointRetries.filter(r=>!r.replayed).length,1);
 assert.equal(checkpointRetries.filter(r=>r.replayed).length,7);
 assert.equal((await read('run_checkpoint',RUN))[0].write_token,next.p_write_token);
 console.log('PASS concurrency: checkpoint race and exact retries retain one cursor, without advancing review revision');

 // Fail before HTTP send, then after server commit but before delivering the response.
 // Use an actual Auth session and actual HTTP request; never fake a successful server mutation.
 let fault=null, delivered=0;
 const interrupted=await connect(async(input,init)=>{
  const isSave=new URL(input instanceof Request?input.url:String(input)).pathname.endsWith('/rpc/save_review_commit');
  if(!isSave||!fault)return fetch(input,init);
  const current=fault; fault=null;
  if(current==='before')throw Error('Synthetic connection lost before send');
  const response=await fetch(input,init);
  assert(response.ok,'Server did not commit before simulated response loss');
  delivered++;
  await response.arrayBuffer();
  throw Error('Synthetic response lost after commit');
 });
 h=await head();before=(await commits()).length;
 const notSent=request(h);fault='before';
 assert((await save(interrupted,notSent)).error);assert.equal(await head(),h);
 assert.equal((await commits()).length,before);
 assert.equal(success(await save(clients[0],notSent)).replayed,false);
 assert.equal(await head(),inc(h));
 h=await head();before=(await commits()).length;
 const lost=request(h);fault='after';
 assert((await save(interrupted,lost)).error);assert.equal(delivered,1);
 assert.equal(await head(),inc(h));
 const recovered=success(await save(clients[1],lost));
 assert.equal(recovered.replayed,true);assert.equal(recovered.committed_seq,inc(h));
 assert.equal((await commits()).length,before+1);assert.equal((await versions(lost.p_operations[0].id)).length,1);
 console.log('PASS recovery: pre-send failure makes no write; lost response after real commit is recoverable by exact retry');
 return {lostRequest:lost,lostReceipt:recovered};
}
