-- Stage 08: bounded, append-only application commands.
begin;
do $$
declare t text;
begin
 foreach t in array array['review_decision','review_decision_version','zone_set','zone_set_version','zone_set_dataset','zone_level','zone_evidence','analysis_baseline','baseline_dataset','research_scenario','scenario_version','news_event','news_event_version','workspace_commit','news_exposure','news_exposure_version'] loop
  execute format('grant select, insert on studio.%I to studio_review_writer',t);
  execute format('create policy application_read on studio.%I for select to studio_review_writer using (workspace_id=(select studio.review_subject()))',t);
  execute format('create policy application_append on studio.%I for insert to studio_review_writer with check (workspace_id=(select studio.review_subject()))',t);
 end loop;
 foreach t in array array['run_dataset','market_bar','workspace','dataset_version'] loop
  execute format('grant select on studio.%I to studio_review_writer',t);
  execute format('create policy application_read on studio.%I for select to studio_review_writer using (workspace_id=(select studio.review_subject()))',t);
 end loop;
end $$;
grant update(head_seq) on studio.workspace to studio_review_writer;
create policy application_head on studio.workspace for update to studio_review_writer using(workspace_id=(select studio.review_subject()) and status='active') with check(workspace_id=(select studio.review_subject()) and status='active');
create function api.save_application_change(p_run uuid,p_expected_head text,p_intent uuid,p_change jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare w uuid:=studio.review_subject(); h bigint; n bigint; st text; digest text; old studio.review_commit%rowtype;
 k text:=p_change->>'kind'; root uuid; prior bigint; wk studio.review_week%rowtype; tr uuid; d studio.run_dataset%rowtype;
 item jsonb; price numeric; levels numeric[]; keys uuid[]; i integer; mid numeric; reason text:=btrim(p_change->>'reason');
 baseline uuid; fp text; bd text; selection text; event_id uuid; event_seq bigint; event_time timestamptz; observation timestamptz;
begin
 if w is null or p_run is null or p_intent is null or p_expected_head is null or p_expected_head !~ '^(0|[1-9][0-9]{0,18})$' or jsonb_typeof(p_change) is distinct from 'object' or octet_length(p_change::text)>65536 or reason is null or length(reason) not between 1 and 1000 then raise exception 'invalid application command' using errcode='22023'; end if;
 digest:=encode(sha256(convert_to(jsonb_build_object('contract','application-v1','head',p_expected_head,'change',p_change)::text,'UTF8')),'hex');
 select head_seq,state into h,st from studio.backtest_run where workspace_id=w and run_id=p_run for update;
 if not found then raise exception 'run unavailable' using errcode='42501'; end if;
 select * into old from studio.review_commit where workspace_id=w and run_id=p_run and intent_token=p_intent;
 if found then
  if old.payload_digest<>digest then raise exception 'duplicate_intent_mismatch' using errcode='22023'; end if;
  return jsonb_build_object('committed_seq',old.seq::text,'head_seq',h::text,'replayed',true);
 end if;
 if st<>'ready' then raise exception 'run unavailable' using errcode='42501'; end if;
 if h<>p_expected_head::bigint then raise exception 'stale_revision' using errcode='PT409'; end if;
 n:=h+1;
 insert into studio.review_commit(workspace_id,run_id,seq,prior_seq,intent_token,payload_digest,actor_id,origin,reason) values(w,p_run,n,nullif(h,0),p_intent,digest,w,'manual',reason);
 if k='decision' then
  tr:=(p_change->>'trade_id')::uuid;
  if not exists(select 1 from studio.actual_trade where workspace_id=w and run_id=p_run and id=tr) then raise exception 'trade unavailable' using errcode='42501'; end if;
  if coalesce(p_change->>'disposition','') not in ('include','exclude') then raise exception 'invalid disposition' using errcode='22023'; end if;
  select id into root from studio.review_decision where workspace_id=w and run_id=p_run and trade_id=tr and purpose='cleaned_baseline';
  if root is null then
   root:=gen_random_uuid();insert into studio.review_decision(workspace_id,run_id,id,trade_id,purpose,created_seq) values(w,p_run,root,tr,'cleaned_baseline',n);
  else select max(seq) into prior from studio.review_decision_version where workspace_id=w and run_id=p_run and root_id=root; end if;
  insert into studio.review_decision_version(workspace_id,run_id,root_id,seq,prior_object_seq,disposition,reason,status,evidence)
  values(w,p_run,root,n,prior,p_change->>'disposition',reason,'active','{}');
 elsif k='zones' then
  select * into wk from studio.review_week where workspace_id=w and run_id=p_run and id=(p_change->>'week_id')::uuid;
  if not found then raise exception 'week unavailable' using errcode='42501'; end if;
  select * into d from studio.run_dataset where workspace_id=w and run_id=p_run and role='primary' order by dataset_id limit 1;
  if not found then raise exception 'primary dataset unavailable'; end if;
  if jsonb_typeof(p_change->'primary') is distinct from 'array' or jsonb_array_length(p_change->'primary') not between 2 and 30 then raise exception 'provide 2–30 primary levels'; end if;
  select id into root from studio.zone_set where workspace_id=w and run_id=p_run and week_id=wk.id and purpose_key='weekly_manual';
  if root is null then root:=gen_random_uuid();insert into studio.zone_set(workspace_id,run_id,id,week_id,purpose_key,created_seq) values(w,p_run,root,wk.id,'weekly_manual',n);
  else select max(seq) into prior from studio.zone_set_version where workspace_id=w and run_id=p_run and root_id=root; end if;
  insert into studio.zone_set_version(workspace_id,run_id,root_id,seq,prior_object_seq,context_start,context_end,evidence_cutoff,coverage_status,method_version,state)
  values(w,p_run,root,n,prior,wk.week_start-interval '504 hours',wk.week_start,wk.week_start,'uncertain','manual-midpoint-v1','draft');
  insert into studio.zone_set_dataset values(w,p_run,root,n,d.dataset_id,d.role);
  levels:=array[]::numeric[];keys:=array[]::uuid[];
  for item in select value from jsonb_array_elements(p_change->'primary') loop
   price:=(item->>'price')::studio.exact;
   if price is null or price<=0 or (cardinality(levels)>0 and price<=levels[cardinality(levels)]) or length(btrim(coalesce(item->>'rationale',''))) not between 1 and 1000 then raise exception 'primary prices must increase and have rationale'; end if;
   levels:=array_append(levels,price);keys:=array_append(keys,gen_random_uuid());i:=cardinality(levels);
   insert into studio.zone_level(workspace_id,run_id,set_id,set_seq,level_key,tier,price,ordinal,label,rationale)
   values(w,p_run,root,n,keys[i],'primary',price,2*i,'Primary C-zone',item->>'rationale');
   if nullif(item->>'bar_start','') is not null then
    observation:=(item->>'bar_start')::timestamptz;
    if not exists(select 1 from studio.market_bar b where b.workspace_id=w and b.dataset_id=d.dataset_id and b.bar_start=observation and b.bar_start>=wk.week_start-interval '504 hours' and b.bar_end<=wk.week_start and b.known_at<=wk.week_start and b.quality='complete' and price between b.low and b.high) then raise exception 'zone evidence must reference a completed context bar touching the level'; end if;
    insert into studio.zone_evidence(workspace_id,run_id,set_id,set_seq,level_key,dataset_id,dataset_role,bar_start,observed_at,price,kind,rationale,availability)
    values(w,p_run,root,n,keys[i],d.dataset_id,d.role,observation,observation,price,'touch',item->>'rationale','retrospective');
   end if;
  end loop;
  if coalesce((p_change->>'midpoints')::boolean,false) then
   for i in 1..cardinality(levels)-1 loop
    mid:=round((levels[i]+levels[i+1])/2,12);
    if mid<=levels[i] or mid>=levels[i+1] then raise exception 'primary spacing too small'; end if;
    insert into studio.zone_level(workspace_id,run_id,set_id,set_seq,level_key,tier,price,lower_primary_key,upper_primary_key,ordinal,label,rationale)
    values(w,p_run,root,n,gen_random_uuid(),'secondary',mid,keys[i],keys[i+1],2*i+1,'Secondary C-zone','Midpoint between adjacent primary zones; spacing aid, not independently validated.');
   end loop;
  end if;
 elsif k='scenario' then
  selection:=p_change->>'selection';
  if selection is null or selection not in ('original','cleaned') or length(btrim(coalesce(p_change->>'title',''))) not between 1 and 200 or h=0 then raise exception 'invalid research scenario'; end if;
  select encode(sha256(convert_to(coalesce(string_agg(rd.dataset_id::text||':'||rd.role||':'||dv.content_digest,',' order by rd.dataset_id,rd.role),''),'UTF8')),'hex') into fp from studio.run_dataset rd join studio.dataset_version dv on (rd.workspace_id,rd.dataset_id)=(dv.workspace_id,dv.id) where rd.workspace_id=w and rd.run_id=p_run;
  bd:=encode(sha256(convert_to(jsonb_build_object('selection',selection,'rev',case when selection='cleaned' then h else null end,'source',fp,'method','manual-v1')::text,'UTF8')),'hex');
  insert into studio.analysis_baseline(workspace_id,run_id,selection,review_seq,definition_version,source_fingerprint,input_digest,assumptions,limitations)
  values(w,p_run,selection,case when selection='cleaned' then h else null end,'manual-v1',fp,bd,'{}','["No hypothetical results computed"]') on conflict(workspace_id,run_id,input_digest) do nothing;
  select id into baseline from studio.analysis_baseline where workspace_id=w and run_id=p_run and input_digest=bd;
  insert into studio.baseline_dataset(workspace_id,run_id,baseline_id,dataset_id,role) select w,p_run,baseline,dataset_id,role from studio.run_dataset where workspace_id=w and run_id=p_run on conflict do nothing;
  root:=gen_random_uuid();
  insert into studio.research_scenario(workspace_id,run_id,id,baseline_id,purpose,created_seq) values(w,p_run,root,baseline,'manual_hypothesis',n);
  insert into studio.scenario_version(workspace_id,run_id,root_id,seq,title,assumption_schema,assumptions,method_version,state) values(w,p_run,root,n,p_change->>'title','manual-v1',jsonb_build_object('hypothesis',reason),'manual-v1','draft');
 elsif k='exposure' then
  tr:=(p_change->>'trade_id')::uuid;event_id:=(p_change->>'event_id')::uuid;event_seq:=(p_change->>'event_seq')::bigint;
  if not exists(select 1 from studio.actual_trade where workspace_id=w and run_id=p_run and id=tr) or not exists(select 1 from studio.news_event_version where workspace_id=w and root_id=event_id and seq=event_seq) then raise exception 'trade or event unavailable' using errcode='42501'; end if;
  if coalesce(p_change->>'classification','') not in ('before','during','after','uncertain') then raise exception 'invalid exposure'; end if;
  select id into root from studio.news_exposure where workspace_id=w and run_id=p_run and trade_id=tr and news_event_id=event_id;
  if root is null then root:=gen_random_uuid();insert into studio.news_exposure(workspace_id,run_id,id,trade_id,news_event_id,created_seq) values(w,p_run,root,tr,event_id,n);
  else select max(seq) into prior from studio.news_exposure_version where workspace_id=w and run_id=p_run and root_id=root; end if;
  insert into studio.news_exposure_version(workspace_id,run_id,root_id,seq,prior_object_seq,news_event_id,news_event_seq,classification,evaluation_basis,note,state) values(w,p_run,root,n,prior,event_id,event_seq,p_change->>'classification','{"method":"manual retrospective"}',reason,'active');
 else raise exception 'unsupported application command' using errcode='22023'; end if;
 update studio.backtest_run set head_seq=n where workspace_id=w and run_id=p_run;
 return jsonb_build_object('committed_seq',n::text,'head_seq',n::text,'replayed',false);
end $$;
create function api.save_news_event(p_expected_head text,p_intent uuid,p_event jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare w uuid:=studio.review_subject(); h bigint; n bigint; st text; digest text; old studio.workspace_commit%rowtype; root uuid; prior bigint; scheduled timestamptz;
begin
 if w is null or p_intent is null or p_expected_head is null or p_expected_head !~ '^(0|[1-9][0-9]{0,18})$' or jsonb_typeof(p_event) is distinct from 'object' or octet_length(p_event::text)>16000 or length(btrim(coalesce(p_event->>'title',''))) not between 1 and 200 or coalesce(p_event->>'currency','') !~ '^[A-Z]{3}$' or coalesce(p_event->>'source_url','') !~ '^https?://[^[:space:]]+$' then raise exception 'invalid news event' using errcode='22023'; end if;
 scheduled:=(p_event->>'scheduled_at')::timestamptz;
 if scheduled is null or not isfinite(scheduled) then raise exception 'scheduled UTC time required'; end if;
 digest:=encode(sha256(convert_to(jsonb_build_object('contract','news-v1','head',p_expected_head,'event',p_event)::text,'UTF8')),'hex');
 select head_seq,status into h,st from studio.workspace where workspace_id=w for update;
 if not found then raise exception 'workspace unavailable' using errcode='42501'; end if;
 select * into old from studio.workspace_commit where workspace_id=w and intent_token=p_intent;
 if found then
  if old.payload_digest<>digest then raise exception 'duplicate_intent_mismatch' using errcode='22023';end if;
  return jsonb_build_object('head_seq',h::text,'committed_seq',old.seq::text,'replayed',true);
 end if;
 if st<>'active' then raise exception 'workspace unavailable' using errcode='42501';end if;
 if h<>p_expected_head::bigint then raise exception 'stale_revision' using errcode='PT409';end if;
 n:=h+1; root:=coalesce((p_event->>'root_id')::uuid,gen_random_uuid());
 insert into studio.workspace_commit(workspace_id,seq,prior_seq,intent_token,payload_digest,actor_id,origin,reason) values(w,n,nullif(h,0),p_intent,digest,w,'manual','Record news event');
 if p_event->>'root_id' is null then insert into studio.news_event(workspace_id,id,source_namespace,created_seq) values(w,root,'manual',n);
 else select max(seq) into prior from studio.news_event_version where workspace_id=w and root_id=root; if prior is null then raise exception 'news event unavailable' using errcode='42501';end if;end if;
 insert into studio.news_event_version(workspace_id,root_id,seq,prior_object_seq,title,currency,scheduled_at,time_precision,source_url,verification,note)
 values(w,root,n,prior,p_event->>'title',p_event->>'currency',scheduled,'minute',p_event->>'source_url','unverified',p_event->>'note');
 update studio.workspace set head_seq=n where workspace_id=w;
 return jsonb_build_object('head_seq',n::text,'committed_seq',n::text,'replayed',false);
end $$;
revoke all on function api.save_application_change(uuid,text,uuid,jsonb),api.save_news_event(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function api.save_application_change(uuid,text,uuid,jsonb),api.save_news_event(text,uuid,jsonb) to authenticated;
grant create on schema api to studio_review_writer;
alter function api.save_application_change(uuid,text,uuid,jsonb) owner to studio_review_writer;
alter function api.save_news_event(text,uuid,jsonb) owner to studio_review_writer;
revoke create on schema api from studio_review_writer;
commit;
