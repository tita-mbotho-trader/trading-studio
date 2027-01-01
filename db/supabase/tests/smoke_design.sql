-- DESIGN TEST DRAFT. Execute ONLY against an isolated disposable local Supabase database,
-- after all eight generated draft migrations have been reviewed and applied there.
-- No production credentials, no destructive reset; all fixture changes are rolled back.
\set ON_ERROR_STOP on
begin;
set local timezone='UTC';
insert into auth.users(id,aud,role,email) values
 ('10000000-0000-0000-0000-000000000001','authenticated','authenticated','owner-a@example.invalid'),
 ('10000000-0000-0000-0000-000000000002','authenticated','authenticated','owner-b@example.invalid');
insert into studio.workspace(workspace_id,label) values
 ('10000000-0000-0000-0000-000000000001','Owner A'),('10000000-0000-0000-0000-000000000002','Owner B');
insert into studio.project(workspace_id,id,name) values
 ('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','A project'),
 ('10000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000002','B project');
-- Fixtures: two independent runs, same dataset, three identical-time trades, source-only versus cleaned.
do $fixture$
declare
 w uuid:='10000000-0000-0000-0000-000000000001';
 p uuid:='20000000-0000-0000-0000-000000000001';
 provider uuid:='30000000-0000-0000-0000-000000000001';
 instr uuid:='30000000-0000-0000-0000-000000000002';
 spec uuid:='30000000-0000-0000-0000-000000000003';
 cal uuid:='30000000-0000-0000-0000-000000000004';
 st uuid:='30000000-0000-0000-0000-000000000005';
 sv uuid:='30000000-0000-0000-0000-000000000006';
 r uuid:='40000000-0000-0000-0000-000000000001';
 r2 uuid:='40000000-0000-0000-0000-000000000002';
 batch uuid:='50000000-0000-0000-0000-000000000001';
 artifact uuid:='50000000-0000-0000-0000-000000000002';
 dataset uuid:='60000000-0000-0000-0000-000000000001';
 tr uuid:='70000000-0000-0000-0000-000000000001';
 wk uuid:='80000000-0000-0000-0000-000000000001';
 decision uuid:='90000000-0000-0000-0000-000000000001';
 i integer;
begin
 insert into studio.market_provider(workspace_id,id,provider_key,name,feed_identity) values(w,provider,'fixture','Fixture feed','fixture');
 insert into studio.instrument(workspace_id,id,canonical_key,symbol,asset_class,base_asset,quote_asset) values(w,instr,'fx:EURUSD','EUR/USD','fx','EUR','USD');
 insert into studio.instrument_spec_version(workspace_id,id,instrument_id,provider_id,source_symbol,version_label,pip_size,provenance)
 values(w,spec,instr,provider,'EURUSD','v1',0.0001,'{}');
 insert into studio.session_calendar_version(workspace_id,id,calendar_key,version_label,timezone_name,day_boundary,week_boundary,schedule,digest,provenance)
 values(w,cal,'fixture','v1','UTC','00:00','MON 00:00','{}', repeat('a',64),'{}');
 insert into studio.strategy(workspace_id,id,name) values(w,st,'Fixture strategy');
 insert into studio.strategy_version(workspace_id,id,strategy_id,version_label,status,rules_digest,source_refs)
 values(w,sv,st,'v1','approved',repeat('b',64),'[]');
 insert into studio.backtest_run(workspace_id,run_id,project_id,strategy_version_id,instrument_spec_id,calendar_id,test_start,test_end,initial_balance,account_currency,risk_basis,risk_value,rr_reward,rr_risk,source_adapter,experiment_kind)
 values(w,r,p,sv,spec,cal,'2026-06-01','2026-06-08',5000,'USD','percent',0.5,1,1,'fixture','original'),
        (w,r2,p,sv,spec,cal,'2026-06-01','2026-06-08',5000,'USD','percent',0.5,1,1,'fixture','independent_retest');
 insert into studio.import_batch(workspace_id,id,intent_token,adapter,adapter_version,contract_version,manifest_digest,target_run_id,expected_counts)
 values(w,batch,gen_random_uuid(),'fixture','v1','v1',repeat('c',64),r,'{}');
 insert into studio.source_artifact(workspace_id,id,staging_batch_id,filename,kind,mime_type,size_bytes,digest,verification,object_path,format_version,state)
 values(w,artifact,batch,'fake.json','chart','application/json',2,repeat('d',64),'client_digest',w::text||'/'||batch::text||'/'||artifact::text,'v1','staged');
 -- Null path must be rejected for a staged artifact.
 begin
   insert into studio.source_artifact(workspace_id,staging_batch_id,filename,kind,mime_type,size_bytes,digest,verification,format_version,state)
   values(w,batch,'invalid','chart','application/json',1,repeat('d',64),'client_digest','v1','staged');
   raise exception 'FAIL: staged artifact without object path accepted';
 exception when check_violation then null; end;
 insert into studio.dataset_version(workspace_id,id,provider_id,instrument_spec_id,calendar_id,timeframe,offer_side,requested_start,requested_end,content_digest,derivation_kind,state)
 values(w,dataset,provider,spec,cal,'H1','BID','2026-06-01','2026-06-08',repeat('e',64),'source','published');
 insert into studio.run_dataset(workspace_id,run_id,dataset_id,role,instrument_spec_id,calendar_id,timeframe,offer_side)
 values(w,r,dataset,'primary',spec,cal,'H1','BID'),(w,r2,dataset,'primary',spec,cal,'H1','BID');
 insert into studio.market_bar(workspace_id,dataset_id,bar_start,bar_end,known_at,open,high,low,close,quality)
 values(w,dataset,'2026-06-01 00:00+00','2026-06-01 01:00+00','2026-06-01 01:00+00',1.10,1.11,1.09,1.105,'complete'),
       (w,dataset,'2026-06-01 01:00+00','2026-06-01 02:00+00','2026-06-01 02:00+00',1.105,1.12,1.10,1.11,'complete'),
       (w,dataset,'2026-06-01 02:00+00','2026-06-01 03:00+00',null,1.11,1.12,1.10,1.11,'partial');
 begin
   insert into studio.market_bar(workspace_id,dataset_id,bar_start,bar_end,known_at,open,high,low,close,quality)
   values(w,dataset,'2026-06-01 03:00+00','2026-06-01 04:00+00','2026-06-01 04:00+00',1.11,1.10,1.09,1.12,'complete');
   raise exception 'FAIL: invalid OHLC accepted';
 exception when check_violation then null; end;
 insert into studio.actual_trade(workspace_id,run_id,id,source_trade_key,side,opened_at,closed_at,entry_price,exit_price,state,evidence_basis,pnl_basis)
 values(w,r,tr,'native-1','buy','2026-06-01 04:00+00','2026-06-01 04:00+00',1.10,1.09,'closed','summary','unknown'),
       (w,r,gen_random_uuid(),'native-2','buy','2026-06-01 04:00+00','2026-06-01 04:00+00',1.10,1.09,'closed','summary','unknown'),
       (w,r,gen_random_uuid(),'native-3','buy','2026-06-01 04:00+00','2026-06-01 04:00+00',1.10,1.09,'closed','summary','unknown');
 for i in 1..10 loop
  insert into studio.review_commit(workspace_id,run_id,seq,prior_seq,intent_token,payload_digest,actor_id,origin,reason)
  values(w,r,i,case when i=1 then null else i-1 end,gen_random_uuid(),repeat('f',64),w,'manual','fixture');
 end loop;
 insert into studio.review_week(workspace_id,run_id,id,week_start,week_end,week_index,created_seq)
 values(w,r,wk,'2026-06-01','2026-06-08',1,1);
 insert into studio.review_week_version(workspace_id,run_id,root_id,seq,state,preparation_status,disclosure_class)
 values(w,r,wk,1,'reviewed','complete','retrospective');
 insert into studio.review_week_version(workspace_id,run_id,root_id,seq,prior_object_seq,state,preparation_status,disclosure_class)
 values(w,r,wk,10,1,'reopened','complete','retrospective');
 insert into studio.review_decision(workspace_id,run_id,id,trade_id,purpose,created_seq) values(w,r,decision,tr,'cleaned_baseline',1);
 insert into studio.review_decision_version(workspace_id,run_id,root_id,seq,disposition,reason,status,evidence)
 values(w,r,decision,1,'include','initial','active','{}');
 insert into studio.review_decision_version(workspace_id,run_id,root_id,seq,prior_object_seq,disposition,reason,status,evidence)
 values(w,r,decision,10,1,'exclude','fixture mistake','active','{}');
 insert into studio.review_commit(workspace_id,run_id,seq,intent_token,payload_digest,actor_id,origin,reason)
 values(w,r2,1,gen_random_uuid(),repeat('f',64),w,'manual','fixture');
 begin
   insert into studio.review_decision(workspace_id,run_id,trade_id,purpose,created_seq)
   values(w,r2,tr,'cleaned_baseline',1);
   raise exception 'FAIL: cross-run trade linked';
 exception when foreign_key_violation then null; end;
 update studio.import_batch set state='committed',finalized_at=now() where workspace_id=w and id=batch;
 update studio.source_artifact set state='committed' where workspace_id=w and id=artifact;
 update studio.backtest_run set state='ready',published_batch_id=batch,head_seq=10 where workspace_id=w and run_id=r;
end $fixture$;
-- Authenticated checks; direct DML must be closed even for the owner.
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000001',true),
       set_config('request.jwt.claims','{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
do $test$
declare n integer;
begin
 if (select count(*) from api.project) <> 1 then raise exception 'FAIL: Owner A project isolation'; end if;
 if (select count(*) from api.actual_trade) <> 3 then raise exception 'FAIL: original source trade count'; end if;
 if (select count(*) from api.cleaned_actual_trade) <> 2 then raise exception 'FAIL: cleaned count/revision ordering'; end if;
 if (select state from api.current_review_week) <> 'reopened' then raise exception 'FAIL: latest revision numeric ordering'; end if;
 select count(*) into n from api.read_completed_bars('40000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000001','2026-06-01 00:00+00','2026-06-02 00:00+00','2026-06-01 01:30+00');
 if n<>1 then raise exception 'FAIL: as-of cutoff should expose one completed bar'; end if;
 if not studio.can_read_artifact('10000000-0000-0000-0000-000000000001/50000000-0000-0000-0000-000000000001/50000000-0000-0000-0000-000000000002') then raise exception 'FAIL: owner cannot read artifact'; end if;
 if studio.can_upload_artifact('10000000-0000-0000-0000-000000000001/50000000-0000-0000-0000-000000000001/50000000-0000-0000-0000-000000000002') then raise exception 'FAIL: committed artifact writable'; end if;
 begin
  update studio.actual_trade set exit_price=9 where workspace_id='10000000-0000-0000-0000-000000000001';
  raise exception 'FAIL: client modified source trade';
 exception when insufficient_privilege then null; end;
end $test$;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',true),
       set_config('request.jwt.claims','{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated"}',true);
do $test$
begin
 if (select count(*) from api.project)<>1 or exists(select 1 from api.actual_trade) then raise exception 'FAIL: Owner B isolation'; end if;
 if studio.can_read_artifact('10000000-0000-0000-0000-000000000001/50000000-0000-0000-0000-000000000001/50000000-0000-0000-0000-000000000002') then raise exception 'FAIL: cross-owner artifact read'; end if;
end $test$;
set local role anon;
select set_config('request.jwt.claim.sub','',true),set_config('request.jwt.claims','{}',true);
do $test$
begin
 begin
  perform count(*) from api.project;
  raise exception 'FAIL: anonymous API select allowed';
 exception when insufficient_privilege then null; end;
end $test$;
reset role;
rollback;
