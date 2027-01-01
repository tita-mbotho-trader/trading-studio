-- Stage 07.6. Owner-scoped run creation and first review-week preparation.
begin;
grant select on studio.backtest_run to studio_review_writer;
grant insert on studio.backtest_run to studio_review_writer;
create policy review_writer_create_run on studio.backtest_run for insert to studio_review_writer
 with check (workspace_id=(select studio.review_subject()) and state='draft' and head_seq=0 and published_batch_id is null);
do $p$ declare t text; begin
 foreach t in array array['project','strategy_version','instrument_spec_version','session_calendar_version'] loop
  execute format('grant select on studio.%I to studio_review_writer',t);
  execute format('create policy connected_catalog_read on studio.%I for select to studio_review_writer using (workspace_id=(select studio.review_subject()))',t);
 end loop;
end $p$;
grant insert on studio.review_week to studio_review_writer;
create policy connected_week_insert on studio.review_week for insert to studio_review_writer with check (workspace_id=(select studio.review_subject()));

create function api.create_draft_run(p_run uuid,p_config jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare w uuid:=studio.review_subject(); r studio.backtest_run%rowtype; existing studio.backtest_run%rowtype;
 keys text[]:=array['project_id','strategy_version_id','instrument_spec_id','calendar_id','test_start','test_end','initial_balance','account_currency','risk_basis','risk_value','rr_reward','rr_risk','source_adapter','experiment_kind','predecessor_run_id'];
begin
 if w is null then raise exception 'unavailable' using errcode='42501'; end if;
 if p_run is null or octet_length(p_config::text)>8192 then raise exception 'invalid run' using errcode='22023'; end if;
 perform studio.review_keys(p_config,keys,array_remove(keys,'predecessor_run_id'));
 r.workspace_id:=w;r.run_id:=p_run;r.project_id:=(p_config->>'project_id')::uuid;
 r.strategy_version_id:=(p_config->>'strategy_version_id')::uuid;r.instrument_spec_id:=(p_config->>'instrument_spec_id')::uuid;r.calendar_id:=(p_config->>'calendar_id')::uuid;
 r.test_start:=studio.review_time(p_config->'test_start');r.test_end:=studio.review_time(p_config->'test_end');
 r.initial_balance:=studio.review_price(p_config->'initial_balance');r.account_currency:=studio.review_text(p_config->'account_currency',3,true);
 r.risk_basis:=studio.review_text(p_config->'risk_basis',30,true);r.risk_value:=studio.review_price(p_config->'risk_value');
 r.rr_reward:=studio.review_price(p_config->'rr_reward');r.rr_risk:=studio.review_price(p_config->'rr_risk');
 r.source_adapter:=studio.review_text(p_config->'source_adapter',30,true);r.experiment_kind:=studio.review_text(p_config->'experiment_kind',30,true);
 r.predecessor_run_id:=(p_config->>'predecessor_run_id')::uuid;
 if r.test_end<=r.test_start or r.test_end-r.test_start>interval '371 days'
 or r.account_currency !~ '^[A-Z]{3}$' or r.risk_basis not in ('percent','fixed_money') or (r.risk_basis='percent' and r.risk_value>100)
 or r.source_adapter not in ('jforex-v1','mt5-v1') or r.experiment_kind not in ('original','independent_retest','rr_variant','reimport')
 or (r.experiment_kind='original')<>(r.predecessor_run_id is null) or r.predecessor_run_id=p_run then
  raise exception 'invalid run config' using errcode='22023';
 end if;
 if not exists(select 1 from studio.project where workspace_id=w and id=r.project_id and status='active')
 or not exists(select 1 from studio.strategy_version where workspace_id=w and id=r.strategy_version_id and status='approved')
 or not exists(select 1 from studio.instrument_spec_version where workspace_id=w and id=r.instrument_spec_id)
 or not exists(select 1 from studio.session_calendar_version where workspace_id=w and id=r.calendar_id and timezone_name='UTC' and day_boundary='00:00' and week_boundary='MON 00:00')
 or (r.predecessor_run_id is not null and not exists(select 1 from studio.backtest_run x where x.workspace_id=w and x.run_id=r.predecessor_run_id and x.project_id=r.project_id and x.state in ('ready','archived'))) then raise exception 'catalog or predecessor unavailable' using errcode='42501'; end if;
 insert into studio.backtest_run(workspace_id,run_id,project_id,strategy_version_id,instrument_spec_id,calendar_id,test_start,test_end,initial_balance,account_currency,risk_basis,risk_value,rr_reward,rr_risk,source_adapter,experiment_kind,predecessor_run_id)
 values(w,p_run,r.project_id,r.strategy_version_id,r.instrument_spec_id,r.calendar_id,r.test_start,r.test_end,r.initial_balance,r.account_currency,r.risk_basis,r.risk_value,r.rr_reward,r.rr_risk,r.source_adapter,r.experiment_kind,r.predecessor_run_id)
 on conflict(workspace_id,run_id) do nothing;
 select * into existing from studio.backtest_run where workspace_id=w and run_id=p_run;
 if (existing.project_id,existing.strategy_version_id,existing.instrument_spec_id,existing.calendar_id,existing.test_start,existing.test_end,existing.initial_balance,existing.account_currency,existing.risk_basis,existing.risk_value,existing.rr_reward,existing.rr_risk,existing.source_adapter,existing.experiment_kind,existing.predecessor_run_id)
 is distinct from (r.project_id,r.strategy_version_id,r.instrument_spec_id,r.calendar_id,r.test_start,r.test_end,r.initial_balance,r.account_currency,r.risk_basis,r.risk_value,r.rr_reward,r.rr_risk,r.source_adapter,r.experiment_kind,r.predecessor_run_id) then raise exception 'run identity conflict' using errcode='PT409'; end if;
 return jsonb_build_object('run_id',p_run,'state',existing.state);
end $$;

create function api.prepare_review_weeks(p_run uuid) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare w uuid:=studio.review_subject(); r studio.backtest_run%rowtype; t timestamptz; n int:=0; wk uuid; h bigint;
begin
 if w is null then raise exception 'unavailable' using errcode='42501'; end if;
 select * into r from studio.backtest_run where workspace_id=w and run_id=p_run for update;
 if not found or r.state<>'ready' then raise exception 'review unavailable' using errcode='42501'; end if;
 if exists(select 1 from studio.review_week where workspace_id=w and run_id=p_run) then
  return jsonb_build_object('head_seq',r.head_seq::text,'week_count',(select count(*) from studio.review_week where workspace_id=w and run_id=p_run),'replayed',true);
 end if;
 if r.head_seq<>0 or r.test_end-r.test_start>interval '371 days' or not exists(select 1 from studio.session_calendar_version where workspace_id=w and id=r.calendar_id and timezone_name='UTC' and day_boundary='00:00' and week_boundary='MON 00:00') then raise exception 'unsupported calendar or existing revision' using errcode='22023'; end if;
 h:=1;
 insert into studio.review_commit(workspace_id,run_id,seq,prior_seq,intent_token,payload_digest,actor_id,origin,reason)
 values(w,p_run,h,null,gen_random_uuid(),encode(sha256(convert_to('prepare-utc-weeks-v1:'||p_run::text,'UTF8')),'hex'),w,'import','Initialize UTC Monday review weeks');
 t:=date_trunc('week',r.test_start at time zone 'UTC') at time zone 'UTC';
 while t<r.test_end loop
  n:=n+1; wk:=gen_random_uuid();
  insert into studio.review_week(workspace_id,run_id,id,week_start,week_end,week_index,created_seq) values(w,p_run,wk,t,t+interval '168 hours',n,h);
  insert into studio.review_week_version(workspace_id,run_id,root_id,seq,prior_object_seq,state,preparation_status,disclosure_class) values(w,p_run,wk,h,null,'draft','not_started','retrospective');
  t:=t+interval '168 hours';
 end loop;
 update studio.backtest_run set head_seq=h where workspace_id=w and run_id=p_run;
 return jsonb_build_object('head_seq',h::text,'week_count',n,'replayed',false);
end $$;
revoke all on function api.create_draft_run(uuid,jsonb),api.prepare_review_weeks(uuid) from public,anon,authenticated;
grant execute on function api.create_draft_run(uuid,jsonb),api.prepare_review_weeks(uuid) to authenticated;
grant create on schema api to studio_review_writer;
alter function api.create_draft_run(uuid,jsonb) owner to studio_review_writer;
alter function api.prepare_review_weeks(uuid) owner to studio_review_writer;
revoke create on schema api from studio_review_writer;
-- Owner-only batch discovery; no normalized/raw payload or storage paths.
grant select(target_run_id,adapter,created_at) on studio.import_batch to authenticated;
create view api.import_batch_status with (security_invoker=true) as select workspace_id,id,target_run_id,adapter,state,created_at from studio.import_batch;
grant select on api.import_batch_status to authenticated;
commit;
