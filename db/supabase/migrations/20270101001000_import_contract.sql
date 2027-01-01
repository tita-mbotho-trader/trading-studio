-- Stage 07.5: bounded trusted-worker import. Never grant commands to browser roles.
begin;
create role studio_import_writer nologin noinherit nobypassrls;
do $grant$ begin execute format('grant studio_import_writer to %I with set true, inherit false',current_user); end $grant$;
grant usage on schema studio,api to studio_import_writer;
grant usage on schema api to service_role;
-- All entry points explicitly bind the workspace from a server-verified Auth subject.
-- Helper functions are private to the dedicated role. No client controls the setting.
do $role$
declare t text;
begin
 foreach t in array array['backtest_run','instrument_spec_version','instrument','import_batch','source_artifact','import_artifact',
 'staged_chunk','source_record','run_artifact','dataset_version','dataset_artifact','market_bar','coverage_interval','run_dataset',
 'source_report','actual_trade','actual_trade_provenance','source_drawing','source_drawing_anchor','source_drawing_provenance','source_position_plan','source_report_provenance']
 loop
  execute format('grant select on studio.%I to studio_import_writer',t);
  execute format('create policy import_read on studio.%I for select to studio_import_writer using (workspace_id=nullif(current_setting(''studio.import_workspace'',true),'''')::uuid)',t);
 end loop;
 foreach t in array array['import_batch','source_artifact','import_artifact','staged_chunk','source_record','run_artifact',
 'dataset_version','dataset_artifact','market_bar','coverage_interval','run_dataset','source_report','actual_trade','actual_trade_provenance',
 'source_drawing','source_drawing_anchor','source_position_plan','source_drawing_provenance','source_report_provenance']
 loop
  execute format('grant insert on studio.%I to studio_import_writer',t);
  execute format('create policy import_insert on studio.%I for insert to studio_import_writer with check (workspace_id=nullif(current_setting(''studio.import_workspace'',true),'''')::uuid)',t);
 end loop;
 foreach t in array array['import_batch','source_artifact','backtest_run'] loop
  execute format('create policy import_update on studio.%I for update to studio_import_writer using (workspace_id=nullif(current_setting(''studio.import_workspace'',true),'''')::uuid) with check (workspace_id=nullif(current_setting(''studio.import_workspace'',true),'''')::uuid)',t);
 end loop;
end $role$;
grant update(state,actual_counts,finalized_at) on studio.import_batch to studio_import_writer;
grant update(state,verification) on studio.source_artifact to studio_import_writer;
grant update(state,published_batch_id) on studio.backtest_run to studio_import_writer;
-- Exact decimals, not silent typmod rounding; helper is not exposed as RPC.
create function studio.import_decimal(v jsonb) returns numeric language plpgsql immutable set search_path=pg_catalog as $$
begin
 if v is null or v='null'::jsonb then return null; end if;
 if jsonb_typeof(v)<>'string' or (v#>>'{}') !~ '^-?(0|[1-9][0-9]{0,17})(\.[0-9]{1,12})?$' then
  raise exception 'invalid exact source decimal' using errcode='22023';
 end if;
 return (v#>>'{}')::numeric;
end $$;
create function studio.import_time(v jsonb) returns timestamptz language plpgsql immutable set search_path=pg_catalog as $$
begin
 if v is null or v='null'::jsonb then return null; end if;
 if jsonb_typeof(v)<>'string' or (v#>>'{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$' then
  raise exception 'source UTC instant required' using errcode='22023';
 end if;
 return (v#>>'{}')::timestamptz;
end $$;
create function studio.import_digest(v jsonb) returns text language sql immutable set search_path=pg_catalog as $$select encode(sha256(convert_to(v::text,'UTF8')),'hex')$$;
revoke all on function studio.import_decimal(jsonb),studio.import_time(jsonb),studio.import_digest(jsonb) from public,anon,authenticated;
grant execute on function studio.import_decimal(jsonb),studio.import_time(jsonb),studio.import_digest(jsonb) to studio_import_writer;

create function api.import_status(p_owner uuid,p_batch uuid) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare b studio.import_batch%rowtype; r studio.backtest_run%rowtype; sym text; files jsonb; preview jsonb;
begin
 if p_owner is null then raise exception 'unavailable' using errcode='42501'; end if;
 perform set_config('studio.import_workspace',p_owner::text,true);
 select * into b from studio.import_batch where workspace_id=p_owner and id=p_batch;
 if not found then raise exception 'unavailable' using errcode='42501'; end if;
 select * into r from studio.backtest_run where workspace_id=p_owner and run_id=b.target_run_id;
 select i.symbol into sym from studio.instrument_spec_version s join studio.instrument i on i.workspace_id=s.workspace_id and i.id=s.instrument_id where s.workspace_id=p_owner and s.id=r.instrument_spec_id;
 select jsonb_agg(jsonb_build_object('role',ia.role,'id',a.id,'filename',a.filename,'mime',a.mime_type,'size',a.size_bytes,'digest',a.digest,'path',a.object_path,'verification',a.verification,'state',a.state) order by ia.role) into files
 from studio.import_artifact ia join studio.source_artifact a on a.workspace_id=ia.workspace_id and a.id=ia.artifact_id where ia.workspace_id=p_owner and ia.batch_id=p_batch;
 if b.state in ('validated','committed') then
  select payload->0 into preview from studio.staged_chunk where workspace_id=p_owner and batch_id=p_batch and kind='meta' and chunk_no=0;
 end if;
 return jsonb_build_object('batch_id',b.id,'run_id',b.target_run_id,'state',b.state,'adapter',b.adapter,'manifest_digest',b.manifest_digest,
  'offset_minutes',b.expected_counts->'offset_minutes','counts',b.actual_counts,'files',files,
  'run',jsonb_build_object('instrument',sym,'currency',r.account_currency,'initial',r.initial_balance::text,'start',r.test_start,'end',r.test_end),'preview',case when preview is null then null else jsonb_set(preview,'{report}',(preview->'report')-'other_events') end);
end $$;

create function api.import_begin(p_owner uuid,p_run uuid,p_intent uuid,p_adapter text,p_offset integer,p_files jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare r studio.backtest_run%rowtype; b studio.import_batch%rowtype; f jsonb; files jsonb; d text; batch uuid; artifact uuid; role_name text;
begin
 if p_owner is null or p_run is null or p_intent is null then raise exception 'unavailable' using errcode='42501'; end if;
 perform set_config('studio.import_workspace',p_owner::text,true);
 if p_adapter not in ('jforex-v1','mt5-v1') or p_offset is null or p_offset not between -720 and 840 or (p_adapter='mt5-v1' and p_offset<>0)
 or jsonb_typeof(p_files) is distinct from 'array' or jsonb_array_length(p_files)<>2 then raise exception 'invalid import manifest' using errcode='22023'; end if;
 for f in select value from jsonb_array_elements(p_files) loop
  if jsonb_typeof(f) is distinct from 'object' or not(f ?& array['role','filename','mime','size','digest'])
   or exists(select 1 from jsonb_object_keys(f) k where k not in ('role','filename','mime','size','digest'))
   or f->>'role' not in ('chart','report') or jsonb_typeof(f->'filename') is distinct from 'string'
   or char_length(f->>'filename') not between 1 and 200 or (f->>'filename') ~ '[/\\[:cntrl:]]' or f->>'filename' in ('.','..')
   or jsonb_typeof(f->'size') is distinct from 'number' or (f->>'size') !~ '^[1-9][0-9]{0,7}$' or (f->>'size')::bigint >10485760
   or jsonb_typeof(f->'digest') is distinct from 'string' or (f->>'digest') !~ '^[0-9a-f]{64}$'
   or f->>'mime' is distinct from (case when f->>'role'='report' and p_adapter='jforex-v1' then 'text/html' else 'application/json' end)
  then raise exception 'invalid file descriptor' using errcode='22023'; end if;
 end loop;
 if (select count(distinct x->>'role') from jsonb_array_elements(p_files) x)<>2 then raise exception 'duplicate role' using errcode='22023'; end if;
 select jsonb_agg(x order by x->>'role') into files from jsonb_array_elements(p_files) x;
 d:=studio.import_digest(jsonb_build_object('adapter',p_adapter,'offset_minutes',p_offset,'files',files,'run',p_run));
 select * into r from studio.backtest_run where workspace_id=p_owner and run_id=p_run for update;
 if not found then raise exception 'unavailable' using errcode='42501'; end if;
 select * into b from studio.import_batch where workspace_id=p_owner and intent_token=p_intent;
 if found then
  if b.target_run_id<>p_run or b.manifest_digest<>d then raise exception 'import intent mismatch' using errcode='PT409'; end if;
  return api.import_status(p_owner,b.id);
 end if;
 if r.state<>'draft' or r.head_seq<>0 or r.source_adapter<>p_adapter then raise exception 'run not importable' using errcode='PT409'; end if;
 if exists(select 1 from studio.import_batch where workspace_id=p_owner and target_run_id=p_run and state in ('staging','validated','committed')) then
  raise exception 'run already has import; retry existing intent or abort' using errcode='PT409';
 end if;
 batch:=gen_random_uuid();
 insert into studio.import_batch(workspace_id,id,intent_token,adapter,adapter_version,contract_version,manifest_digest,target_run_id,expected_counts)
 values(p_owner,batch,p_intent,p_adapter,'v1','v1',d,p_run,jsonb_build_object('file_count',2,'offset_minutes',p_offset));
 for f in select value from jsonb_array_elements(files) loop
  artifact:=gen_random_uuid();role_name:=f->>'role';
  insert into studio.source_artifact(workspace_id,id,staging_batch_id,filename,kind,mime_type,size_bytes,digest,verification,object_path,format_version,state)
  values(p_owner,artifact,batch,f->>'filename',role_name,f->>'mime',(f->>'size')::bigint,f->>'digest','client_digest',p_owner::text||'/'||batch::text||'/'||artifact::text,'v1','staged');
  insert into studio.import_artifact(workspace_id,batch_id,artifact_id,role,integrity_status) values(p_owner,batch,artifact,role_name,'declared');
 end loop;
 return api.import_status(p_owner,batch);
end $$;

-- One materialization routine serves both rehearsal (rolled back) and confirmed commit.
create function studio.materialize_import(w uuid,batch uuid,payload jsonb) returns void language plpgsql set search_path=pg_catalog as $$
declare b studio.import_batch%rowtype; r studio.backtest_run%rowtype; spec studio.instrument_spec_version%rowtype; sym text;
 chart jsonb:=payload->'meta'->'chart'; report jsonb:=payload->'meta'->'report'; m jsonb:=payload->'meta'; x jsonb; a jsonb; plan jsonb;
 chart_id uuid; report_id uuid; rec uuid; item uuid; ds uuid; dd text; n integer; prev_end timestamptz; first_bar timestamptz; last_bar timestamptz;
 from_ts timestamptz; to_ts timestamptz; st timestamptz; en timestamptz; op timestamptz; cl timestamptz; bar_interval interval; ord integer; role_name text;
begin
 select * into b from studio.import_batch where workspace_id=w and id=batch;
 select * into r from studio.backtest_run where workspace_id=w and run_id=b.target_run_id;
 select * into spec from studio.instrument_spec_version where workspace_id=w and id=r.instrument_spec_id;
 select symbol into sym from studio.instrument where workspace_id=w and id=spec.instrument_id;
 select artifact_id into chart_id from studio.import_artifact where workspace_id=w and batch_id=batch and role='chart';
 select artifact_id into report_id from studio.import_artifact where workspace_id=w and batch_id=batch and role='report';
 if r.state<>'draft' or r.head_seq<>0 or b.state not in ('staging','validated') or chart_id is null or report_id is null
   or m->>'adapter' is distinct from b.adapter or m->'offset_minutes' is distinct from b.expected_counts->'offset_minutes'
   or chart->>'instrument' is distinct from sym or report->>'instrument' is distinct from sym
   or chart->>'currency' is distinct from r.account_currency or report->>'currency' is distinct from r.account_currency
   or studio.import_decimal(report->'initial') is distinct from r.initial_balance
   or jsonb_typeof(payload->'bars') is distinct from 'array' or jsonb_typeof(payload->'trades') is distinct from 'array'
   or jsonb_typeof(payload->'drawings') is distinct from 'array' or jsonb_typeof(m->'warnings') is distinct from 'array'
   or jsonb_array_length(payload->'bars') not between 1 and 10000 or jsonb_array_length(payload->'trades')>10000
   or jsonb_array_length(payload->'drawings')>10128 or (report->>'closed_count')::integer<>jsonb_array_length(payload->'trades')
 then raise exception 'import scope, count or normalized envelope mismatch' using errcode='22023'; end if;
 from_ts:=studio.import_time(chart->'start');to_ts:=studio.import_time(chart->'end');
 if from_ts is null or to_ts is null or from_ts>r.test_start or to_ts<r.test_end or from_ts>=to_ts or
   studio.import_time(report->'start')>r.test_start or studio.import_time(report->'end')<r.test_end
   or studio.import_time(report->'end')>to_ts or studio.import_time(report->'start')>studio.import_time(report->'end')
 then raise exception 'source range does not cover configured run' using errcode='22023'; end if;
 bar_interval:=case chart->>'timeframe' when 'H1' then interval '1 hour' when 'M30' then interval '30 minutes' end;
 if bar_interval is null or chart->>'offer_side' not in ('BID','ASK') or (b.adapter='jforex-v1' and chart->>'timeframe'<>'H1') then raise exception 'invalid chart timeframe/side' using errcode='22023'; end if;
 insert into studio.run_artifact(workspace_id,run_id,artifact_id,role) values(w,r.run_id,chart_id,'chart'),(w,r.run_id,report_id,'report');
 rec:=gen_random_uuid();
 insert into studio.source_record(workspace_id,id,run_id,batch_id,artifact_id,artifact_role,record_type,native_locator,payload,provenance_kind)
 values(w,rec,r.run_id,batch,report_id,'report','report','summary',report,'parsed');
 insert into studio.source_report(workspace_id,run_id,source_record_id,currency,raw_start,raw_end,initial_equity,final_equity,reported_closed_count,reported_totals,warnings)
 values(w,r.run_id,rec,r.account_currency,report->>'raw_start',report->>'raw_end',studio.import_decimal(report->'initial'),studio.import_decimal(report->'final'),(report->>'closed_count')::int,report,m->'warnings');
 insert into studio.source_report_provenance(workspace_id,run_id,source_record_id,role,method_version) values(w,r.run_id,rec,'report','v1');
 -- Content identity is server-derived from exact ordered normalized bars. Identical data
 -- can be referenced by independent runs; original artifacts remain run-scoped.
 dd:=studio.import_digest(payload->'bars');
 for x in select value from jsonb_array_elements(payload->'bars') loop
  st:=studio.import_time(x->'start');en:=studio.import_time(x->'end');
  if st is null or en is null or st<from_ts or en>to_ts or en-st<>bar_interval or (prev_end is not null and st<prev_end)
  or exists(select 1 from unnest(array['open','high','low','close']) k where studio.import_decimal(x->k) is null)
  or least(studio.import_decimal(x->'open'),studio.import_decimal(x->'high'),studio.import_decimal(x->'low'),studio.import_decimal(x->'close'))<=0
  or studio.import_decimal(x->'high')<greatest(studio.import_decimal(x->'open'),studio.import_decimal(x->'close'),studio.import_decimal(x->'low'))
  or studio.import_decimal(x->'low')>least(studio.import_decimal(x->'open'),studio.import_decimal(x->'close'),studio.import_decimal(x->'high'))
  or studio.import_decimal(x->'volume')<0 then raise exception 'invalid candle' using errcode='22023'; end if;
  first_bar:=coalesce(first_bar,st);last_bar:=en;prev_end:=en;
 end loop;
 insert into studio.dataset_version(workspace_id,provider_id,instrument_spec_id,calendar_id,timeframe,offer_side,requested_start,requested_end,observed_start,observed_end,content_digest,derivation_kind,state)
 values(w,spec.provider_id,r.instrument_spec_id,r.calendar_id,chart->>'timeframe',chart->>'offer_side',from_ts,to_ts,first_bar,last_bar,dd,'source','published')
 on conflict(workspace_id,provider_id,instrument_spec_id,calendar_id,timeframe,offer_side,requested_start,requested_end,content_digest) do nothing returning id into ds;
 if ds is not null then
  prev_end:=from_ts;n:=0;
  for x in select value from jsonb_array_elements(payload->'bars') loop
   st:=studio.import_time(x->'start');en:=studio.import_time(x->'end');
   if st>prev_end then insert into studio.coverage_interval(workspace_id,dataset_id,starts_at,ends_at,classification,method_version) values(w,ds,prev_end,st,'uncertain','v1'); end if;
   insert into studio.market_bar(workspace_id,dataset_id,bar_start,bar_end,known_at,open,high,low,close,volume,volume_unit,quality,source_locator)
   values(w,ds,st,en,en,studio.import_decimal(x->'open'),studio.import_decimal(x->'high'),studio.import_decimal(x->'low'),studio.import_decimal(x->'close'),studio.import_decimal(x->'volume'),case when studio.import_decimal(x->'volume') is not null then 'source_unclassified' end,'complete','bars['||n||']');
   prev_end:=en;n:=n+1;
  end loop;
  if prev_end<to_ts then insert into studio.coverage_interval(workspace_id,dataset_id,starts_at,ends_at,classification,method_version) values(w,ds,prev_end,to_ts,'uncertain','v1'); end if;
  insert into studio.coverage_interval(workspace_id,dataset_id,starts_at,ends_at,classification,method_version)
  select w,ds,min(bar_start),max(bar_end),'present','v1' from
  (select m.bar_start,m.bar_end,sum(case when prior=bar_start then 0 else 1 end) over(order by bar_start) grp from
   (select bar_start,bar_end,lag(bar_end) over(order by bar_start) prior from studio.market_bar where workspace_id=w and dataset_id=ds) m) grouped group by grp;
 else
  select id into ds from studio.dataset_version where workspace_id=w and provider_id=spec.provider_id and instrument_spec_id=r.instrument_spec_id and calendar_id=r.calendar_id and timeframe=chart->>'timeframe' and offer_side=chart->>'offer_side' and requested_start=from_ts and requested_end=to_ts and content_digest=dd and state='published';
  if ds is null then raise exception 'dataset version unavailable' using errcode='PT409'; end if;
 end if;
 insert into studio.dataset_artifact(workspace_id,dataset_id,artifact_id,role,parser_version,locator) values(w,ds,chart_id,'chart','v1','bars');
 insert into studio.run_dataset(workspace_id,run_id,dataset_id,role,instrument_spec_id,calendar_id,timeframe,offer_side,requested_start,requested_end)
 values(w,r.run_id,ds,'primary',r.instrument_spec_id,r.calendar_id,chart->>'timeframe',chart->>'offer_side',from_ts,to_ts);
 n:=0;
 for x in select value from jsonb_array_elements(payload->'trades') loop
  op:=studio.import_time(x->'opened');cl:=studio.import_time(x->'closed');
  if op is null or cl is null or op<r.test_start or cl>r.test_end or op>cl or x->>'side' not in ('buy','sell')
   or exists(select 1 from unnest(array['entry','exit','units']) k where studio.import_decimal(x->k) is null)
   or studio.import_decimal(x->'entry')<=0 or studio.import_decimal(x->'exit')<=0 or studio.import_decimal(x->'units')<=0
   or nullif(x->>'key','') is null then raise exception 'invalid source trade' using errcode='22023'; end if;
  rec:=gen_random_uuid();item:=gen_random_uuid();
  insert into studio.source_record(workspace_id,id,run_id,batch_id,artifact_id,artifact_role,record_type,native_locator,native_id,payload,provenance_kind)
  values(w,rec,r.run_id,batch,report_id,'report','closed_trade','trades['||n||']',x->>'key',x->'raw','parsed');
  insert into studio.actual_trade(workspace_id,run_id,id,source_trade_key,side,opened_at,closed_at,entry_price,summary_entry_price,exit_price,raw_quantity,raw_unit,normalized_units,state,reported_pnl,pnl_currency,pnl_basis,reported_pips,exit_reason,evidence_basis,source_record_id)
  values(w,r.run_id,item,x->>'key',x->>'side',op,cl,studio.import_decimal(x->'entry'),studio.import_decimal(x->'summary_entry'),studio.import_decimal(x->'exit'),studio.import_decimal(x->'units'),'units',studio.import_decimal(x->'units'),'closed',studio.import_decimal(x->'pnl'),case when x->>'pnl' is not null then r.account_currency end,'unknown',studio.import_decimal(x->'pips'),x->>'reason','summary',rec);
  insert into studio.actual_trade_provenance(workspace_id,run_id,target_id,source_record_id,role,method_version) values(w,r.run_id,item,rec,'original','v1');
  n:=n+1;
 end loop;
 n:=0;
 for x in select value from jsonb_array_elements(payload->'drawings') loop
  rec:=gen_random_uuid();item:=gen_random_uuid();
  insert into studio.source_record(workspace_id,id,run_id,batch_id,artifact_id,artifact_role,record_type,native_locator,native_id,payload,provenance_kind)
  values(w,rec,r.run_id,batch,chart_id,'chart','drawing','drawings['||n||']',x->>'key',x->'raw','parsed');
  insert into studio.source_drawing(workspace_id,run_id,id,artifact_id,artifact_role,namespace,native_key,kind,label,style,captured_at,availability,is_locked,is_hidden,renderer_status,raw_payload,source_record_id)
  values(w,r.run_id,item,chart_id,'chart',x->>'namespace',x->>'key',x->>'kind',x->>'label',x->'style',studio.import_time(chart->'captured'),'retrospective',(x->>'locked')::boolean,(x->>'hidden')::boolean,x->>'status',x->'raw',rec);
  insert into studio.source_drawing_provenance(workspace_id,run_id,target_id,source_record_id,role,method_version) values(w,r.run_id,item,rec,'original','v1');
  ord:=0;
  for a in select value from jsonb_array_elements(x->'anchors') loop
   insert into studio.source_drawing_anchor(workspace_id,run_id,drawing_id,ordinal,role,anchor_time,price)
   values(w,r.run_id,item,ord,'source',studio.import_time(a->'time'),studio.import_decimal(a->'price'));
   ord:=ord+1;
  end loop;
  plan:=x->'plan';
  if plan is not null and plan<>'null'::jsonb then
   insert into studio.source_position_plan(workspace_id,run_id,drawing_id,side,entry_price,sl_price,tp_price,starts_at,ends_at,risk_basis,risk_value,reference_balance,reference_currency,geometry_valid)
   values(w,r.run_id,item,plan->>'side',studio.import_decimal(plan->'entry'),studio.import_decimal(plan->'sl'),studio.import_decimal(plan->'tp'),studio.import_time(plan->'start'),studio.import_time(plan->'end'),plan->>'risk_basis',studio.import_decimal(plan->'risk_value'),studio.import_decimal(plan->'balance'),plan->>'currency',true);
  end if;
  n:=n+1;
 end loop;
 update studio.source_artifact set state='committed',verification='server_verified' where workspace_id=w and staging_batch_id=batch;
 update studio.import_batch set state='committed',finalized_at=now() where workspace_id=w and id=batch;
 update studio.backtest_run set state='ready',published_batch_id=batch where workspace_id=w and run_id=r.run_id and state='draft' and head_seq=0;
 if not found then raise exception 'run changed during import' using errcode='PT409'; end if;
end $$;
revoke all on function studio.materialize_import(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function studio.materialize_import(uuid,uuid,jsonb) to studio_import_writer;

create function studio.import_payload(w uuid,batch uuid) returns jsonb language sql stable set search_path=pg_catalog as $$
 select jsonb_build_object('meta',(select payload->0 from studio.staged_chunk where workspace_id=w and batch_id=batch and kind='meta' and chunk_no=0),
 'bars',coalesce((select jsonb_agg(e.value order by c.chunk_no,e.ordinality) from studio.staged_chunk c cross join lateral jsonb_array_elements(c.payload) with ordinality e where c.workspace_id=w and c.batch_id=batch and c.kind='bars'),'[]'::jsonb),
 'trades',coalesce((select jsonb_agg(e.value order by c.chunk_no,e.ordinality) from studio.staged_chunk c cross join lateral jsonb_array_elements(c.payload) with ordinality e where c.workspace_id=w and c.batch_id=batch and c.kind='trades'),'[]'::jsonb),
 'drawings',coalesce((select jsonb_agg(e.value order by c.chunk_no,e.ordinality) from studio.staged_chunk c cross join lateral jsonb_array_elements(c.payload) with ordinality e where c.workspace_id=w and c.batch_id=batch and c.kind='drawings'),'[]'::jsonb))
$$;
revoke all on function studio.import_payload(uuid,uuid) from public,anon,authenticated;
grant execute on function studio.import_payload(uuid,uuid) to studio_import_writer;
grant update(integrity_status) on studio.import_artifact to studio_import_writer;
create policy import_update on studio.import_artifact for update to studio_import_writer using (workspace_id=nullif(current_setting('studio.import_workspace',true),'')::uuid) with check (workspace_id=nullif(current_setting('studio.import_workspace',true),'')::uuid);

create function api.import_validate(p_owner uuid,p_batch uuid,p_manifest text,p_payload jsonb) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare b studio.import_batch%rowtype; d text; k text; target uuid;
begin
 if p_owner is null then raise exception 'unavailable' using errcode='42501'; end if;
 perform set_config('studio.import_workspace',p_owner::text,true);
 select target_run_id into target from studio.import_batch where workspace_id=p_owner and id=p_batch;
 if not found then raise exception 'unavailable' using errcode='42501'; end if;
 perform 1 from studio.backtest_run where workspace_id=p_owner and run_id=target for update;
 select * into b from studio.import_batch where workspace_id=p_owner and id=p_batch for update;
 if p_manifest is distinct from b.manifest_digest::text then raise exception 'manifest changed' using errcode='PT409'; end if;
 if jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text)>8388608
 or not (p_payload ?& array['meta','bars','trades','drawings'])
 or exists(select 1 from jsonb_object_keys(p_payload) x where x not in ('meta','bars','trades','drawings'))
 or jsonb_typeof(p_payload->'meta') is distinct from 'object'
 or jsonb_typeof(p_payload->'bars') is distinct from 'array' or jsonb_typeof(p_payload->'trades') is distinct from 'array'
 or jsonb_typeof(p_payload->'drawings') is distinct from 'array' then raise exception 'invalid normalized payload' using errcode='22023'; end if;
 d:=studio.import_digest(p_payload);
 if b.state in ('validated','committed') then
  if d is distinct from b.actual_counts->>'preview_digest' then raise exception 'validated preview differs' using errcode='PT409'; end if;
  return api.import_status(p_owner,p_batch);
 end if;
 if b.state<>'staging' then raise exception 'batch not staging' using errcode='PT409'; end if;
 -- Rehearse all inserts, foreign keys and checks, then deliberately roll back.
 begin
  perform studio.materialize_import(p_owner,p_batch,p_payload);
  raise exception 'rehearsal rollback' using errcode='P7501';
 exception when sqlstate 'P7501' then null;
 end;
 insert into studio.staged_chunk(workspace_id,batch_id,kind,chunk_no,record_count,payload_digest,payload)
 values(p_owner,p_batch,'meta',0,1,studio.import_digest(jsonb_build_array(p_payload->'meta')),jsonb_build_array(p_payload->'meta'));
 foreach k in array array['bars','trades','drawings'] loop
  insert into studio.staged_chunk(workspace_id,batch_id,kind,chunk_no,record_count,payload_digest,payload)
  select p_owner,p_batch,k,chunk_no,count(*)::int,studio.import_digest(jsonb_agg(value order by ord)),jsonb_agg(value order by ord)
  from (select value,ord,((ord-1)/1000)::int chunk_no from jsonb_array_elements(p_payload->k) with ordinality as j(value,ord)) a group by chunk_no;
 end loop;
 update studio.source_artifact set verification='server_verified' where workspace_id=p_owner and staging_batch_id=p_batch;
 update studio.import_artifact set integrity_status='verified' where workspace_id=p_owner and batch_id=p_batch;
 update studio.import_batch set state='validated',actual_counts=jsonb_build_object('bars',jsonb_array_length(p_payload->'bars'),'trades',jsonb_array_length(p_payload->'trades'),'drawings',jsonb_array_length(p_payload->'drawings'),'positions',(select count(*) from jsonb_array_elements(p_payload->'drawings') x where x->'plan' is not null and x->'plan'<>'null'::jsonb),'preview_digest',d) where workspace_id=p_owner and id=p_batch;
 return api.import_status(p_owner,p_batch);
end $$;

create function api.import_commit(p_owner uuid,p_batch uuid,p_preview_digest text) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare b studio.import_batch%rowtype; target uuid; payload jsonb;
begin
 if p_owner is null then raise exception 'unavailable' using errcode='42501'; end if;
 perform set_config('studio.import_workspace',p_owner::text,true);
 select target_run_id into target from studio.import_batch where workspace_id=p_owner and id=p_batch;
 if not found then raise exception 'unavailable' using errcode='42501'; end if;
 perform 1 from studio.backtest_run where workspace_id=p_owner and run_id=target for update;
 select * into b from studio.import_batch where workspace_id=p_owner and id=p_batch for update;
 if b.state not in ('validated','committed') or p_preview_digest is null or p_preview_digest is distinct from b.actual_counts->>'preview_digest' then raise exception 'confirmed preview required' using errcode='PT409'; end if;
 if b.state='committed' then return api.import_status(p_owner,p_batch); end if;
 payload:=studio.import_payload(p_owner,p_batch);
 if studio.import_digest(payload)<>p_preview_digest then raise exception 'stored preview changed' using errcode='PT409'; end if;
 perform studio.materialize_import(p_owner,p_batch,payload);
 return api.import_status(p_owner,p_batch);
end $$;

create function api.import_abort(p_owner uuid,p_batch uuid) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare b studio.import_batch%rowtype; target uuid;
begin
 if p_owner is null then raise exception 'unavailable' using errcode='42501'; end if;
 perform set_config('studio.import_workspace',p_owner::text,true);
 select target_run_id into target from studio.import_batch where workspace_id=p_owner and id=p_batch;
 if not found then raise exception 'unavailable' using errcode='42501'; end if;
 perform 1 from studio.backtest_run where workspace_id=p_owner and run_id=target for update;
 select * into b from studio.import_batch where workspace_id=p_owner and id=p_batch for update;
 if b.state not in ('staging','validated','aborted') then raise exception 'batch cannot be aborted' using errcode='PT409'; end if;
 update studio.import_batch set state='aborted' where workspace_id=p_owner and id=p_batch;
 return api.import_status(p_owner,p_batch);
end $$;
grant create on schema api to studio_import_writer;
do $permissions$
declare f regprocedure;
begin
 foreach f in array array['api.import_status(uuid,uuid)'::regprocedure,'api.import_begin(uuid,uuid,uuid,text,integer,jsonb)'::regprocedure,
 'api.import_validate(uuid,uuid,text,jsonb)'::regprocedure,'api.import_commit(uuid,uuid,text)'::regprocedure,'api.import_abort(uuid,uuid)'::regprocedure] loop
  execute format('revoke all on function %s from public,anon,authenticated',f);
  execute format('grant execute on function %s to service_role',f);
  execute format('alter function %s owner to studio_import_writer',f);
 end loop;
end $permissions$;
revoke create on schema api from studio_import_writer;
commit;
