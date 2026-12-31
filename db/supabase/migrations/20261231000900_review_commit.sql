-- Stage 07.3: isolated, bounded retrospective review command.
-- Source import/publication, historical-evidence verification and restore stay closed.
begin;
create role studio_review_writer nologin noinherit nobypassrls;
-- A hosted Supabase migration role cannot grant custom roles USAGE on auth.
-- Resolve the trusted request subject through a narrowly granted, argument-free helper.
-- Resolve the literal role name safely: Supabase role hooks have had crashes
-- when a GRANT names CURRENT_USER directly.
do $grant_writer$
begin
 execute format('grant studio_review_writer to %I with set true, inherit false',current_user);
end $grant_writer$;
grant usage on schema studio, api to studio_review_writer;
create function studio.review_subject() returns uuid
language sql stable security definer set search_path=pg_catalog as $$ select auth.uid() $$;
revoke all on function studio.review_subject() from public,anon,authenticated;
grant execute on function studio.review_subject() to studio_review_writer;

-- The command role cannot mutate original evidence, existing revision rows or root identities.
grant select (workspace_id, run_id, state, head_seq) on studio.backtest_run to studio_review_writer;
grant update (head_seq) on studio.backtest_run to studio_review_writer;
create policy review_writer_read on studio.backtest_run for select to studio_review_writer
 using (workspace_id = (select studio.review_subject()));
create policy review_writer_head on studio.backtest_run for update to studio_review_writer
 using (workspace_id = (select studio.review_subject()) and state = 'ready')
 with check (workspace_id = (select studio.review_subject()) and state = 'ready');
grant select (workspace_id, run_id, id, opened_at) on studio.actual_trade to studio_review_writer;
create policy review_writer_read on studio.actual_trade for select to studio_review_writer
 using (workspace_id = (select studio.review_subject()));
grant select on studio.review_week to studio_review_writer;
create policy review_writer_read on studio.review_week for select to studio_review_writer
 using (workspace_id = (select studio.review_subject()));

do $role$
declare t text;
begin
 foreach t in array array['review_commit','review_week_version','trade_review','trade_review_version',
  'missed_opportunity','missed_opportunity_version','mentor_position','mentor_position_version',
  'drawing','drawing_version','drawing_anchor','run_lesson','run_lesson_version']
 loop
  execute format('grant select, insert on studio.%I to studio_review_writer',t);
  execute format('create policy review_writer_read on studio.%I for select to studio_review_writer using (workspace_id = (select studio.review_subject()))',t);
  execute format('create policy review_writer_append on studio.%I for insert to studio_review_writer with check (workspace_id = (select studio.review_subject()))',t);
 end loop;
end $role$;

create function studio.review_keys(j jsonb, allowed text[], required text[]) returns void
language plpgsql immutable set search_path=pg_catalog as $$
begin
 if jsonb_typeof(j) is distinct from 'object' or not (j ?& required)
   or exists(select 1 from jsonb_object_keys(j) k where not(k=any(allowed))) then
  raise exception 'invalid review object fields' using errcode='22023';
 end if;
end $$;
create function studio.review_seq(j jsonb) returns bigint
language plpgsql immutable set search_path=pg_catalog as $$
begin
 if j is null or j='null'::jsonb then return null; end if;
 if jsonb_typeof(j)<>'string' or (j#>>'{}') !~ '^(0|[1-9][0-9]{0,18})$' then
  raise exception 'revision must be a canonical integer string' using errcode='22023';
 end if;
 return (j#>>'{}')::bigint;
end $$;
create function studio.review_time(j jsonb) returns timestamptz
language plpgsql stable set search_path=pg_catalog as $$
begin
 if jsonb_typeof(j) is distinct from 'string' or (j#>>'{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?Z$' then
  raise exception 'UTC timestamp required' using errcode='22023';
 end if;
 return (j#>>'{}')::timestamptz;
end $$;
create function studio.review_price(j jsonb) returns numeric
language plpgsql immutable set search_path=pg_catalog as $$
begin
 if jsonb_typeof(j) is distinct from 'string' or (j#>>'{}') !~ '^(0|[1-9][0-9]{0,17})(\.[0-9]{1,12})?$'
   or (j#>>'{}')::numeric<=0 then
  raise exception 'positive exact price string required' using errcode='22023';
 end if;
 return (j#>>'{}')::numeric;
end $$;
create function studio.review_text(j jsonb, maxlen integer, required boolean) returns text
language plpgsql immutable set search_path=pg_catalog as $$
begin
 if (j is null or j='null'::jsonb) and not required then return null; end if;
 if jsonb_typeof(j) is distinct from 'string' or length(j#>>'{}')>maxlen or (required and btrim(j#>>'{}')='') then
  raise exception 'invalid review text' using errcode='22023';
 end if;
 return j#>>'{}';
end $$;
create function studio.review_guard(prior bigint, actual bigint, old_state text, new_state text) returns void
language plpgsql immutable set search_path=pg_catalog as $$
begin
 if prior is distinct from actual then raise exception 'stale_object_revision' using errcode='40001'; end if;
 if old_state='retired' or (actual is null and new_state='retired') then
  raise exception 'retired objects cannot be created or restored by this command' using errcode='22023';
 end if;
end $$;
revoke all on function studio.review_keys(jsonb,text[],text[]), studio.review_seq(jsonb),
 studio.review_time(jsonb), studio.review_price(jsonb), studio.review_text(jsonb,integer,boolean),
 studio.review_guard(bigint,bigint,text,text) from public, anon, authenticated;
grant execute on function studio.review_keys(jsonb,text[],text[]), studio.review_seq(jsonb),
 studio.review_time(jsonb), studio.review_price(jsonb), studio.review_text(jsonb,integer,boolean),
 studio.review_guard(bigint,bigint,text,text) to studio_review_writer;

-- One owner, one ready run, one previously prepared week, ordered typed operations.
-- Explicit prior version on every root; identical retry returns original receipt even after later saves.
create function api.save_review_commit(p_run uuid, p_week uuid, p_expected_head text,
 p_intent_token uuid, p_reason text, p_operations jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
 w uuid := studio.review_subject();
 h bigint; n bigint; expected bigint; run_state text; digest text; existing studio.review_commit%rowtype;
 wk studio.review_week%rowtype; op jsonb; a jsonb; results jsonb:='[]'::jsonb;
 kind text; root uuid; prior bigint; actual bigint; old_state text; new_state text;
 common text[]:=array['kind','id','prior_seq','state'];
 trade uuid; link_trade uuid; link_missed uuid; pos uuid; posseq bigint; pos_state text;
 week_root studio.trade_review%rowtype; missed_root studio.missed_opportunity%rowtype;
 position_root studio.mentor_position%rowtype; drawing_root studio.drawing%rowtype;
 lesson_root studio.run_lesson%rowtype; prep text;
 side text; at_time timestamptz; until_time timestamptz; entry numeric; sl numeric; tp numeric;
 dkind text; layer_name text; category_name text; anchor_count integer; i integer;
 t1 timestamptz; t2 timestamptz; price1 numeric; price2 numeric;
begin
 if w is null then raise exception 'review unavailable' using errcode='42501'; end if;
 if p_run is null or p_week is null or p_intent_token is null
   or p_reason is null or char_length(p_reason)>1000 or btrim(p_reason)=''
   or p_expected_head is null or p_expected_head !~ '^(0|[1-9][0-9]{0,18})$'
   or jsonb_typeof(p_operations) is distinct from 'array' then
  raise exception 'invalid review command' using errcode='22023';
 end if;
 if jsonb_array_length(p_operations) not between 1 and 100 or octet_length(p_operations::text)>262144 then
  raise exception 'review operation count or payload size outside bounds' using errcode='22023';
 end if;
 expected:=p_expected_head::bigint;
 digest:=encode(sha256(convert_to(jsonb_build_object('contract',1,'week',p_week,'expected_head',p_expected_head,
    'reason',p_reason,'operations',p_operations)::text,'UTF8')),'hex');
 select r.head_seq,r.state into h,run_state from studio.backtest_run r
  where r.workspace_id=w and r.run_id=p_run for update;
 if not found then raise exception 'review unavailable' using errcode='42501'; end if;
 select * into existing from studio.review_commit c where c.workspace_id=w and c.run_id=p_run and c.intent_token=p_intent_token;
 if found then
  if existing.payload_digest<>digest then raise exception 'duplicate_intent_mismatch' using errcode='22023'; end if;
  select jsonb_agg(jsonb_build_object('kind',x->>'kind','id',(x->>'id')::uuid::text,'seq',existing.seq::text) order by ord)
   into results from jsonb_array_elements(p_operations) with ordinality as e(x,ord);
  return jsonb_build_object('committed_seq',existing.seq::text,'head_seq',h::text,'replayed',true,'objects',results);
 end if;
 if run_state<>'ready' then raise exception 'review unavailable' using errcode='42501'; end if;
 if h<>expected then raise exception 'stale_revision' using errcode='40001'; end if;
 select * into wk from studio.review_week v where v.workspace_id=w and v.run_id=p_run and v.id=p_week and v.created_seq<=h;
 if not found then raise exception 'review week unavailable' using errcode='42501'; end if;
 select v.state into old_state from studio.review_week_version v
  where v.workspace_id=w and v.run_id=p_run and v.root_id=p_week and v.seq<=h order by v.seq desc limit 1;
 if not found or old_state='retired' then raise exception 'review week unavailable' using errcode='42501'; end if;
 n:=h+1;
 insert into studio.review_commit(workspace_id,run_id,seq,prior_seq,intent_token,payload_digest,actor_id,origin,reason)
 values(w,p_run,n,nullif(h,0),p_intent_token,digest,w,'manual',p_reason);
 for op in select value from jsonb_array_elements(p_operations) loop
  if jsonb_typeof(op) is distinct from 'object' or not(op ?& common) or jsonb_typeof(op->'id') is distinct from 'string'
    or jsonb_typeof(op->'kind') is distinct from 'string' or jsonb_typeof(op->'state') is distinct from 'string' then
   raise exception 'invalid review operation' using errcode='22023';
  end if;
  kind:=op->>'kind'; root:=(op->>'id')::uuid; prior:=studio.review_seq(op->'prior_seq'); new_state:=op->>'state';
  if root is null or exists(select 1 from jsonb_array_elements(results) e where e->>'kind'=kind and (e->>'id')::uuid=root) then
   raise exception 'duplicate or missing operation root' using errcode='22023';
  end if;
  if kind<>'lesson' and new_state not in ('draft','in_review','reviewed','reopened','retired') then
   raise exception 'invalid review state' using errcode='22023';
  end if;
  if kind in ('trade_review','missed_opportunity','mentor_position') and new_state='retired' then
   raise exception 'retiring linked review parents requires a separate validated command' using errcode='22023';
  end if;
  case kind
  when 'week' then
   perform studio.review_keys(op, common||array['summary','preparation_status'],common||array['summary','preparation_status']);
   if root<>p_week or new_state='retired' then raise exception 'invalid week revision' using errcode='22023'; end if;
   select v.seq,v.state into actual,old_state from studio.review_week_version v where v.workspace_id=w and v.run_id=p_run and v.root_id=root and v.seq<=h order by v.seq desc limit 1;
   perform studio.review_guard(prior,actual,old_state,new_state);
   prep:=studio.review_text(op->'preparation_status',30,true);
   if prep not in ('not_started','incomplete','complete','uncertain') then raise exception 'invalid preparation state' using errcode='22023'; end if;
   insert into studio.review_week_version(workspace_id,run_id,root_id,seq,prior_object_seq,state,preparation_status,summary,completed_at,disclosure_class)
    values(w,p_run,root,n,actual,new_state,prep,studio.review_text(op->'summary',10000,false),case when new_state='reviewed' then now() end,'retrospective');
  when 'trade_review' then
   perform studio.review_keys(op,common||array['trade_id','setup_classification','rationale','strengths','errors'],common||array['trade_id','setup_classification']);
   trade:=(op->>'trade_id')::uuid;
   if not exists(select 1 from studio.actual_trade t where t.workspace_id=w and t.run_id=p_run and t.id=trade and t.opened_at>=wk.week_start and t.opened_at<wk.week_end) then
    raise exception 'trade unavailable for week' using errcode='22023';
   end if;
   select * into week_root from studio.trade_review t where t.workspace_id=w and t.run_id=p_run and t.id=root;
   select v.seq,v.state into actual,old_state from studio.trade_review_version v where v.workspace_id=w and v.run_id=p_run and v.root_id=root and v.seq<=h order by v.seq desc limit 1;
   perform studio.review_guard(prior,actual,old_state,new_state);
   if actual is null then
    insert into studio.trade_review(workspace_id,run_id,id,trade_id,week_id,created_seq) values(w,p_run,root,trade,p_week,n);
   elsif week_root.week_id is distinct from p_week or week_root.trade_id is distinct from trade then
    raise exception 'review root scope immutable' using errcode='22023';
   end if;
   -- Preserve any existing pinned candidate/source selection; changing selections needs a later validated command.
   insert into studio.trade_review_version(workspace_id,run_id,root_id,seq,prior_object_seq,trade_id,state,setup_classification,rationale,strengths,errors,selected_position_id,selected_position_seq,selected_source_association_id,disclosure_class)
   values(w,p_run,root,n,actual,trade,new_state,studio.review_text(op->'setup_classification',30,true),
    studio.review_text(op->'rationale',10000,false),studio.review_text(op->'strengths',10000,false),studio.review_text(op->'errors',10000,false),
    (select selected_position_id from studio.trade_review_version v where v.workspace_id=w and v.run_id=p_run and v.root_id=root and v.seq=actual),
    (select selected_position_seq from studio.trade_review_version v where v.workspace_id=w and v.run_id=p_run and v.root_id=root and v.seq=actual),
    (select selected_source_association_id from studio.trade_review_version v where v.workspace_id=w and v.run_id=p_run and v.root_id=root and v.seq=actual),'retrospective');
  when 'missed_opportunity' then
   perform studio.review_keys(op,common||array['observed_at','rationale'],common||array['observed_at','rationale']);
   at_time:=studio.review_time(op->'observed_at');
   if at_time<wk.week_start or at_time>=wk.week_end then raise exception 'missed observation outside review week' using errcode='22023'; end if;
   select * into missed_root from studio.missed_opportunity t where t.workspace_id=w and t.run_id=p_run and t.id=root;
   select v.seq,v.state into actual,old_state from studio.missed_opportunity_version v where v.workspace_id=w and v.run_id=p_run and v.root_id=root and v.seq<=h order by v.seq desc limit 1;
   perform studio.review_guard(prior,actual,old_state,new_state);
   if actual is null then insert into studio.missed_opportunity(workspace_id,run_id,id,week_id,created_seq) values(w,p_run,root,p_week,n);
   elsif missed_root.week_id is distinct from p_week then raise exception 'missed root scope immutable' using errcode='22023'; end if;
   insert into studio.missed_opportunity_version(workspace_id,run_id,root_id,seq,prior_object_seq,state,observed_at,rationale,selected_position_id,selected_position_seq,disclosure_class)
   values(w,p_run,root,n,actual,new_state,at_time,studio.review_text(op->'rationale',10000,true),
    (select selected_position_id from studio.missed_opportunity_version v where v.workspace_id=w and v.run_id=p_run and v.root_id=root and v.seq=actual),
    (select selected_position_seq from studio.missed_opportunity_version v where v.workspace_id=w and v.run_id=p_run and v.root_id=root and v.seq=actual),'retrospective');
  when 'mentor_position' then
   perform studio.review_keys(op,common||array['trade_review_id','missed_id','side','entry_at','entry','sl','tp','display_end','rationale'],
    common||array['side','entry_at','entry','sl','tp','display_end']);
   link_trade:=(op->>'trade_review_id')::uuid; link_missed:=(op->>'missed_id')::uuid;
   if num_nonnulls(link_trade,link_missed)<>1 then raise exception 'exactly one position parent required' using errcode='22023'; end if;
   if link_trade is not null then
    if not exists(select 1 from studio.trade_review t where t.workspace_id=w and t.run_id=p_run and t.id=link_trade and t.week_id=p_week
       and (select v.state from studio.trade_review_version v where v.workspace_id=w and v.run_id=p_run and v.root_id=t.id and v.seq<=n order by v.seq desc limit 1)<>'retired') then raise exception 'position parent unavailable' using errcode='22023'; end if;
   else
    if not exists(select 1 from studio.missed_opportunity t where t.workspace_id=w and t.run_id=p_run and t.id=link_missed and t.week_id=p_week
       and (select v.state from studio.missed_opportunity_version v where v.workspace_id=w and v.run_id=p_run and v.root_id=t.id and v.seq<=n order by v.seq desc limit 1)<>'retired') then raise exception 'position parent unavailable' using errcode='22023'; end if;
   end if;
   side:=studio.review_text(op->'side',4,true); at_time:=studio.review_time(op->'entry_at'); until_time:=studio.review_time(op->'display_end');
   entry:=studio.review_price(op->'entry'); sl:=studio.review_price(op->'sl'); tp:=studio.review_price(op->'tp');
   if at_time<wk.week_start or at_time>=wk.week_end or until_time<=at_time or not ((side='buy' and sl<entry and entry<tp) or (side='sell' and tp<entry and entry<sl)) then
    raise exception 'invalid position geometry or week' using errcode='22023';
   end if;
   select * into position_root from studio.mentor_position t where t.workspace_id=w and t.run_id=p_run and t.id=root;
   select v.seq,v.state into actual,old_state from studio.mentor_position_version v where v.workspace_id=w and v.run_id=p_run and v.root_id=root and v.seq<=h order by v.seq desc limit 1;
   perform studio.review_guard(prior,actual,old_state,new_state);
   if actual is null then
    insert into studio.mentor_position(workspace_id,run_id,id,trade_review_id,missed_id,origin,created_seq) values(w,p_run,root,link_trade,link_missed,'mentor',n);
   elsif position_root.origin<>'mentor' or position_root.trade_review_id is distinct from link_trade or position_root.missed_id is distinct from link_missed then raise exception 'position root scope immutable' using errcode='22023'; end if;
   if actual is not null and exists(select 1 from studio.mentor_position_version v where v.workspace_id=w and v.run_id=p_run and v.root_id=root and v.seq=actual and v.outcome_status<>'unassessed') then
    raise exception 'assessed candidate revision requires an explicit outcome policy' using errcode='22023';
   end if;
   -- A changed hypothetical position is a new unassessed candidate revision, not an actual execution.
   insert into studio.mentor_position_version(workspace_id,run_id,root_id,seq,prior_object_seq,state,side,entry_at,entry_price,sl_price,tp_price,display_end,rationale,outcome_status,assumptions,disclosure_class)
   values(w,p_run,root,n,actual,new_state,side,at_time,entry,sl,tp,until_time,studio.review_text(op->'rationale',10000,false),'unassessed','{}','retrospective');
  when 'drawing' then
   perform studio.review_keys(op,common||array['drawing_kind','layer','label','anchors','position_id','position_seq','style','is_locked','is_hidden'],
    common||array['drawing_kind','layer','anchors','style','is_locked','is_hidden']);
   dkind:=studio.review_text(op->'drawing_kind',20,true); layer_name:=studio.review_text(op->'layer',30,true);
   if layer_name not in ('owner_analysis','mentor_analysis','research') or dkind not in ('horizontal','trendline','rectangle','position_ref')
    or jsonb_typeof(op->'anchors') is distinct from 'array' or jsonb_typeof(op->'style') is distinct from 'object'
    or octet_length((op->'style')::text)>4096 or jsonb_typeof(op->'is_locked') is distinct from 'boolean' or jsonb_typeof(op->'is_hidden') is distinct from 'boolean' then
    raise exception 'invalid drawing fields' using errcode='22023';
   end if;
   -- No freeform style HTML, CSS or external URLs. Only inert bounded color and width.
   perform studio.review_keys(op->'style',array['color','width'],array[]::text[]);
   if (op->'style' ? 'color' and (jsonb_typeof(op->'style'->'color') is distinct from 'string' or (op->'style'->>'color') !~ '^#[0-9A-Fa-f]{6}$'))
    or (op->'style' ? 'width' and (jsonb_typeof(op->'style'->'width') is distinct from 'number' or (op->'style'->>'width') !~ '^[1-5]$')) then
    raise exception 'invalid drawing style' using errcode='22023';
   end if;
   anchor_count:=jsonb_array_length(op->'anchors'); pos:=(op->>'position_id')::uuid; posseq:=studio.review_seq(op->'position_seq');
   link_trade:=null; link_missed:=null;
   if dkind='position_ref' then
    if anchor_count<>0 or pos is null or posseq is null or layer_name<>'mentor_analysis' then raise exception 'position reference must have zero anchors' using errcode='22023'; end if;
    select * into position_root from studio.mentor_position t where t.workspace_id=w and t.run_id=p_run and t.id=pos;
    if not found or posseq>n then raise exception 'position unavailable for drawing' using errcode='22023'; end if;
    link_trade:=position_root.trade_review_id; link_missed:=position_root.missed_id;
    select v.state into pos_state from studio.mentor_position_version v where v.workspace_id=w and v.run_id=p_run and v.root_id=pos and v.seq=posseq;
    if not found or pos_state='retired' or position_root.origin<>'mentor'
      or (link_trade is not null and not exists(select 1 from studio.trade_review t where t.workspace_id=w and t.run_id=p_run and t.id=link_trade and t.week_id=p_week))
      or (link_missed is not null and not exists(select 1 from studio.missed_opportunity t where t.workspace_id=w and t.run_id=p_run and t.id=link_missed and t.week_id=p_week)) then
     raise exception 'position unavailable for drawing' using errcode='22023';
    end if;
   else
    if pos is not null or posseq is not null or (dkind='horizontal' and anchor_count<>1) or (dkind in ('trendline','rectangle') and anchor_count<>2) then raise exception 'invalid drawing anchor count or reference' using errcode='22023'; end if;
   end if;
   select * into drawing_root from studio.drawing t where t.workspace_id=w and t.run_id=p_run and t.id=root;
   select v.seq,v.state into actual,old_state from studio.drawing_version v where v.workspace_id=w and v.run_id=p_run and v.root_id=root and v.seq<=h order by v.seq desc limit 1;
   perform studio.review_guard(prior,actual,old_state,new_state);
   if actual is null then
    insert into studio.drawing(workspace_id,run_id,id,week_id,trade_review_id,missed_id,layer,origin,created_seq)
    values(w,p_run,root,p_week,link_trade,link_missed,layer_name,case when layer_name='mentor_analysis' then 'mentor' else 'owner' end,n);
   elsif drawing_root.week_id is distinct from p_week or drawing_root.layer is distinct from layer_name or drawing_root.trade_review_id is distinct from link_trade or drawing_root.missed_id is distinct from link_missed or drawing_root.copied_source_id is not null then
    raise exception 'drawing root scope immutable' using errcode='22023';
   end if;
   insert into studio.drawing_version(workspace_id,run_id,root_id,seq,prior_object_seq,kind,state,style,label,is_locked,is_hidden,mentor_position_id,mentor_position_seq,disclosure_class)
   values(w,p_run,root,n,actual,dkind,new_state,op->'style',studio.review_text(op->'label',200,false),(op->>'is_locked')::boolean,(op->>'is_hidden')::boolean,pos,posseq,'retrospective');
   i:=0; t1:=null; t2:=null; price1:=null; price2:=null;
   for a in select value from jsonb_array_elements(op->'anchors') loop
    perform studio.review_keys(a,array['time','price'],array['price']);
    entry:=studio.review_price(a->'price');
    if dkind='horizontal' then
     if a ? 'time' then raise exception 'horizontal uses price only' using errcode='22023'; end if;
     at_time:=null;
    else at_time:=studio.review_time(a->'time'); end if;
    if i=0 then t1:=at_time; price1:=entry; else t2:=at_time; price2:=entry; end if;
    insert into studio.drawing_anchor(workspace_id,run_id,drawing_id,drawing_seq,ordinal,role,anchor_time,price)
    values(w,p_run,root,n,i,case when dkind='horizontal' then 'price' when i=0 then 'start' else 'end' end,at_time,entry);
    i:=i+1;
   end loop;
   if dkind in ('trendline','rectangle') and t1>=t2 or dkind='rectangle' and price1=price2 then raise exception 'invalid ordered drawing geometry' using errcode='22023'; end if;
  when 'lesson' then
   perform studio.review_keys(op,common||array['category','title','observation','classification','improvement_action'],
    common||array['category','title','observation','classification']);
   category_name:=studio.review_text(op->'category',30,true);
   if new_state not in ('active','retired') then raise exception 'invalid lesson state' using errcode='22023'; end if;
   select * into lesson_root from studio.run_lesson t where t.workspace_id=w and t.run_id=p_run and t.id=root;
   select v.seq,v.state into actual,old_state from studio.run_lesson_version v where v.workspace_id=w and v.run_id=p_run and v.root_id=root and v.seq<=h order by v.seq desc limit 1;
   perform studio.review_guard(prior,actual,old_state,new_state);
   if actual is null then insert into studio.run_lesson(workspace_id,run_id,id,week_id,category,created_seq) values(w,p_run,root,p_week,category_name,n);
   elsif lesson_root.week_id is distinct from p_week or lesson_root.category is distinct from category_name or lesson_root.trade_review_id is not null then raise exception 'lesson root scope immutable' using errcode='22023'; end if;
   insert into studio.run_lesson_version(workspace_id,run_id,root_id,seq,prior_object_seq,title,observation,evidence,classification,improvement_action,state)
    values(w,p_run,root,n,actual,studio.review_text(op->'title',200,true),studio.review_text(op->'observation',10000,true),'{}',studio.review_text(op->'classification',30,true),studio.review_text(op->'improvement_action',10000,false),new_state);
  else raise exception 'unsupported review operation' using errcode='22023';
  end case;
  results:=results||jsonb_build_array(jsonb_build_object('kind',kind,'id',root::text,'seq',n::text));
 end loop;
 update studio.backtest_run r set head_seq=n where r.workspace_id=w and r.run_id=p_run and r.head_seq=h;
 if not found then raise exception 'stale_revision' using errcode='40001'; end if;
 return jsonb_build_object('committed_seq',n::text,'head_seq',n::text,'replayed',false,'objects',results);
end $$;
revoke all on function api.save_review_commit(uuid,uuid,text,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function api.save_review_commit(uuid,uuid,text,uuid,text,jsonb) to authenticated;
grant create on schema api to studio_review_writer;
alter function api.save_review_commit(uuid,uuid,text,uuid,text,jsonb) owner to studio_review_writer;
revoke create on schema api from studio_review_writer;
-- Checkpoint is independent of review commits: saving a cursor never completes a review/stage.
grant select, insert on studio.run_checkpoint to studio_review_writer;
grant update (stage_no,week_id,trade_review_id,view_mode,cutoff,timeframe,visible_start,visible_end,saved_seq,write_token,updated_at)
 on studio.run_checkpoint to studio_review_writer;
create policy review_writer_read on studio.run_checkpoint for select to studio_review_writer using (workspace_id=(select studio.review_subject()));
create policy review_writer_insert on studio.run_checkpoint for insert to studio_review_writer with check (workspace_id=(select studio.review_subject()));
create policy review_writer_update on studio.run_checkpoint for update to studio_review_writer using (workspace_id=(select studio.review_subject())) with check (workspace_id=(select studio.review_subject()));
create function api.save_checkpoint(p_run uuid, p_expected_write_token uuid, p_write_token uuid, p_checkpoint jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
 w uuid:=studio.review_subject(); h bigint; s bigint; st text; existing studio.run_checkpoint%rowtype;
 wk uuid; tr uuid; stage smallint; mode text; tf text; cut timestamptz; first_time timestamptz; last_time timestamptz;
begin
 if w is null then raise exception 'checkpoint unavailable' using errcode='42501'; end if;
 if p_run is null or p_write_token is null or octet_length(p_checkpoint::text)>4096 then
  raise exception 'invalid checkpoint command' using errcode='22023';
 end if;
 perform studio.review_keys(p_checkpoint,array['saved_seq','stage_no','week_id','trade_review_id','view_mode','cutoff','timeframe','visible_start','visible_end'],
  array['saved_seq','stage_no','week_id','view_mode','timeframe']);
 s:=studio.review_seq(p_checkpoint->'saved_seq'); wk:=(p_checkpoint->>'week_id')::uuid; tr:=(p_checkpoint->>'trade_review_id')::uuid;
 if jsonb_typeof(p_checkpoint->'stage_no') is distinct from 'number' or (p_checkpoint->>'stage_no') !~ '^[1-7]$' then raise exception 'invalid checkpoint stage' using errcode='22023'; end if;
 stage:=(p_checkpoint->>'stage_no')::smallint;
 mode:=studio.review_text(p_checkpoint->'view_mode',20,true); tf:=studio.review_text(p_checkpoint->'timeframe',10,true);
 if p_checkpoint->>'cutoff' is not null then cut:=studio.review_time(p_checkpoint->'cutoff'); end if;
 if p_checkpoint->>'visible_start' is not null then first_time:=studio.review_time(p_checkpoint->'visible_start'); end if;
 if p_checkpoint->>'visible_end' is not null then last_time:=studio.review_time(p_checkpoint->'visible_end'); end if;
 if s is null or wk is null or mode not in ('preparation','at_entry','comparison','retrospective') or tf not in ('M30','H1','H4','D1','W1')
  or (first_time is null)<>(last_time is null) or first_time>=last_time
  or (mode='at_entry' and (cut is null or (last_time is not null and last_time>cut))) then raise exception 'invalid checkpoint fields' using errcode='22023'; end if;
 select r.head_seq,r.state into h,st from studio.backtest_run r where r.workspace_id=w and r.run_id=p_run for update;
 if not found or st<>'ready' then raise exception 'checkpoint unavailable' using errcode='42501'; end if;
 if s>h or not exists(select 1 from studio.review_week v where v.workspace_id=w and v.run_id=p_run and v.id=wk and v.created_seq<=s
  and (select rv.state from studio.review_week_version rv where rv.workspace_id=w and rv.run_id=p_run and rv.root_id=wk and rv.seq<=s order by rv.seq desc limit 1)<>'retired') then
  raise exception 'checkpoint revision or week unavailable' using errcode='22023';
 end if;
 if tr is not null and not exists(select 1 from studio.trade_review t join studio.actual_trade a on a.workspace_id=t.workspace_id and a.run_id=t.run_id and a.id=t.trade_id
  where t.workspace_id=w and t.run_id=p_run and t.id=tr and t.week_id=wk and t.created_seq<=s
  and (select rv.state from studio.trade_review_version rv where rv.workspace_id=w and rv.run_id=p_run and rv.root_id=tr and rv.seq<=s order by rv.seq desc limit 1)<>'retired'
  and (mode<>'at_entry' or cut<=a.opened_at)) then raise exception 'checkpoint trade unavailable' using errcode='22023'; end if;
 select * into existing from studio.run_checkpoint c where c.workspace_id=w and c.run_id=p_run;
 if found and existing.write_token=p_write_token then
  if (existing.stage_no,existing.week_id,existing.trade_review_id,existing.view_mode,existing.cutoff,existing.timeframe,existing.visible_start,existing.visible_end,existing.saved_seq)
    is distinct from (stage,wk,tr,mode,cut,tf,first_time,last_time,s) then raise exception 'duplicate_checkpoint_token_mismatch' using errcode='22023'; end if;
  return jsonb_build_object('saved_seq',s::text,'write_token',p_write_token,'replayed',true);
 end if;
 if existing.write_token is distinct from p_expected_write_token then raise exception 'stale_checkpoint' using errcode='40001'; end if;
 insert into studio.run_checkpoint(workspace_id,run_id,stage_no,week_id,trade_review_id,view_mode,cutoff,timeframe,visible_start,visible_end,saved_seq,write_token)
 values(w,p_run,stage,wk,tr,mode,cut,tf,first_time,last_time,s,p_write_token)
 on conflict (workspace_id,run_id) do update set stage_no=excluded.stage_no,week_id=excluded.week_id,trade_review_id=excluded.trade_review_id,
 view_mode=excluded.view_mode,cutoff=excluded.cutoff,timeframe=excluded.timeframe,visible_start=excluded.visible_start,visible_end=excluded.visible_end,
 saved_seq=excluded.saved_seq,write_token=excluded.write_token,updated_at=now();
 return jsonb_build_object('saved_seq',s::text,'write_token',p_write_token,'replayed',false);
end $$;
revoke all on function api.save_checkpoint(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function api.save_checkpoint(uuid,uuid,uuid,jsonb) to authenticated;
grant create on schema api to studio_review_writer;
alter function api.save_checkpoint(uuid,uuid,uuid,jsonb) owner to studio_review_writer;
revoke create on schema api from studio_review_writer;
commit;
