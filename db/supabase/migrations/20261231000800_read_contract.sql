-- DESIGN DRAFT. Exact decimals returned as text; range cap enforced, never silently truncated.
begin;
create function api.read_completed_bars(p_run uuid,p_dataset uuid,p_from timestamptz,p_to timestamptz,p_cutoff timestamptz default null)
returns table (bar_start timestamptz,bar_end timestamptz,known_at timestamptz,open text,high text,low text,close text,volume text)
language plpgsql stable security invoker set search_path=pg_catalog as $$
declare n bigint;
begin
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) or p_from >= p_to or (p_cutoff is not null and not isfinite(p_cutoff)) then raise exception 'invalid range'; end if;
  if not exists (select 1 from studio.run_dataset rd join studio.backtest_run r using(workspace_id,run_id)
    where rd.workspace_id=(select auth.uid()) and rd.run_id=p_run and rd.dataset_id=p_dataset and r.state in ('ready','archived')) then raise exception 'dataset unavailable'; end if;
  select count(*) into n from studio.market_bar b where b.workspace_id=(select auth.uid()) and b.dataset_id=p_dataset
    and b.bar_start >= p_from and b.bar_start < p_to and b.quality='complete'
    and (p_cutoff is null or (b.bar_end <= p_cutoff and b.known_at <= p_cutoff));
  if n > 50000 then raise exception 'range exceeds 50000 complete bars; request a smaller range'; end if;
  return query select b.bar_start::timestamptz,b.bar_end::timestamptz,b.known_at::timestamptz,b.open::text,b.high::text,b.low::text,b.close::text,b.volume::text
    from studio.market_bar b where b.workspace_id=(select auth.uid()) and b.dataset_id=p_dataset and b.bar_start >= p_from and b.bar_start < p_to
    and b.quality='complete' and (p_cutoff is null or (b.bar_end <= p_cutoff and b.known_at <= p_cutoff)) order by b.bar_start;
end $$;
revoke all on function api.read_completed_bars(uuid,uuid,timestamptz,timestamptz,timestamptz) from public, anon, authenticated;
grant execute on function api.read_completed_bars(uuid,uuid,timestamptz,timestamptz,timestamptz) to authenticated;
create view api.current_trade_review with (security_invoker=true) as select distinct on (v.workspace_id, v.run_id, v.root_id) v.workspace_id, v.run_id, v.root_id, v.seq::text as seq, v.prior_object_seq::text as prior_object_seq, v.trade_id, v.state, v.setup_classification, v.rationale, v.strengths, v.errors, v.selected_position_id, v.selected_position_seq::text as selected_position_seq, v.selected_source_association_id, v.evidence_cutoff, v.historical_available_at, v.disclosure_class from studio.trade_review_version v join studio.backtest_run h using(workspace_id,run_id) where h.state in ('ready','archived') and v.seq <= h.head_seq order by v.workspace_id, v.run_id, v.root_id, v.seq desc;
grant select on api.current_trade_review to authenticated;
create view api.current_missed_opportunity with (security_invoker=true) as select distinct on (v.workspace_id, v.run_id, v.root_id) v.workspace_id, v.run_id, v.root_id, v.seq::text as seq, v.prior_object_seq::text as prior_object_seq, v.state, v.observed_at, v.rationale, v.selected_position_id, v.selected_position_seq::text as selected_position_seq, v.evidence_cutoff, v.historical_available_at, v.disclosure_class from studio.missed_opportunity_version v join studio.backtest_run h using(workspace_id,run_id) where h.state in ('ready','archived') and v.seq <= h.head_seq order by v.workspace_id, v.run_id, v.root_id, v.seq desc;
grant select on api.current_missed_opportunity to authenticated;
create view api.current_review_decision with (security_invoker=true) as select distinct on (v.workspace_id, v.run_id, v.root_id) v.workspace_id, v.run_id, v.root_id, v.seq::text as seq, v.prior_object_seq::text as prior_object_seq, v.disposition, v.reason, v.related_decision_id, v.status, v.evidence from studio.review_decision_version v join studio.backtest_run h using(workspace_id,run_id) where h.state in ('ready','archived') and v.seq <= h.head_seq order by v.workspace_id, v.run_id, v.root_id, v.seq desc;
grant select on api.current_review_decision to authenticated;
create view api.current_drawing with (security_invoker=true) as select distinct on (v.workspace_id, v.run_id, v.root_id) v.workspace_id, v.run_id, v.root_id, v.seq::text as seq, v.prior_object_seq::text as prior_object_seq, v.kind, v.state, v.style, v.label, v.is_locked, v.is_hidden, v.mentor_position_id, v.mentor_position_seq::text as mentor_position_seq, v.zone_set_id, v.zone_set_seq::text as zone_set_seq, v.level_key, v.evidence_cutoff, v.historical_available_at, v.disclosure_class from studio.drawing_version v join studio.backtest_run h using(workspace_id,run_id) where h.state in ('ready','archived') and v.seq <= h.head_seq order by v.workspace_id, v.run_id, v.root_id, v.seq desc;
grant select on api.current_drawing to authenticated;
create view api.current_review_week with (security_invoker=true) as select distinct on (v.workspace_id, v.run_id, v.root_id) v.workspace_id, v.run_id, v.root_id, v.seq::text as seq, v.prior_object_seq::text as prior_object_seq, v.state, v.preparation_status, v.summary, v.completed_at, v.evidence_cutoff, v.historical_available_at, v.disclosure_class from studio.review_week_version v join studio.backtest_run h using(workspace_id,run_id) where h.state in ('ready','archived') and v.seq <= h.head_seq order by v.workspace_id, v.run_id, v.root_id, v.seq desc;
grant select on api.current_review_week to authenticated;
create view api.current_zone_set with (security_invoker=true) as select distinct on (v.workspace_id, v.run_id, v.root_id) v.workspace_id, v.run_id, v.root_id, v.seq::text as seq, v.prior_object_seq::text as prior_object_seq, v.context_start, v.context_end, v.evidence_cutoff, v.coverage_status, v.method_version, v.state, v.completed_at from studio.zone_set_version v join studio.backtest_run h using(workspace_id,run_id) where h.state in ('ready','archived') and v.seq <= h.head_seq order by v.workspace_id, v.run_id, v.root_id, v.seq desc;
grant select on api.current_zone_set to authenticated;
create view api.current_mentor_position with (security_invoker=true) as select distinct on (v.workspace_id, v.run_id, v.root_id) v.workspace_id, v.run_id, v.root_id, v.seq::text as seq, v.prior_object_seq::text as prior_object_seq, v.state, v.side, v.entry_at, v.entry_price::text as entry_price, v.sl_price::text as sl_price, v.tp_price::text as tp_price, v.display_end, v.planned_units::text as planned_units, v.risk_budget::text as risk_budget, v.risk_currency, v.rationale, v.exit_at, v.exit_price::text as exit_price, v.outcome_status, v.outcome_method, v.hypothetical_pnl::text as hypothetical_pnl, v.pnl_currency, v.assumptions, v.evidence_cutoff, v.historical_available_at, v.disclosure_class from studio.mentor_position_version v join studio.backtest_run h using(workspace_id,run_id) where h.state in ('ready','archived') and v.seq <= h.head_seq order by v.workspace_id, v.run_id, v.root_id, v.seq desc;
grant select on api.current_mentor_position to authenticated;
create view api.current_run_stage with (security_invoker=true) as select distinct on (v.workspace_id, v.run_id, v.root_id) v.workspace_id, v.run_id, v.root_id, v.seq::text as seq, v.prior_object_seq::text as prior_object_seq, v.state, v.summary, v.completed_at, v.related_retest_run_id, v.reason from studio.run_stage_version v join studio.backtest_run h using(workspace_id,run_id) where h.state in ('ready','archived') and v.seq <= h.head_seq order by v.workspace_id, v.run_id, v.root_id, v.seq desc;
grant select on api.current_run_stage to authenticated;
create view api.current_run_lesson with (security_invoker=true) as select distinct on (v.workspace_id, v.run_id, v.root_id) v.workspace_id, v.run_id, v.root_id, v.seq::text as seq, v.prior_object_seq::text as prior_object_seq, v.title, v.observation, v.evidence, v.classification, v.improvement_action, v.state from studio.run_lesson_version v join studio.backtest_run h using(workspace_id,run_id) where h.state in ('ready','archived') and v.seq <= h.head_seq order by v.workspace_id, v.run_id, v.root_id, v.seq desc;
grant select on api.current_run_lesson to authenticated;
create view api.current_workspace_lesson with (security_invoker=true) as select distinct on (v.workspace_id, v.root_id) v.workspace_id, v.root_id, v.seq::text as seq, v.prior_object_seq::text as prior_object_seq, v.title, v.observation, v.evidence, v.classification, v.improvement_action, v.state from studio.workspace_lesson_version v join studio.workspace h using(workspace_id) where v.seq <= h.head_seq order by v.workspace_id, v.root_id, v.seq desc;
grant select on api.current_workspace_lesson to authenticated;
create view api.current_news_event with (security_invoker=true) as select distinct on (v.workspace_id, v.root_id) v.workspace_id, v.root_id, v.seq::text as seq, v.prior_object_seq::text as prior_object_seq, v.title, v.currency, v.scheduled_at, v.released_at, v.time_precision, v.source_url, v.verified_at, v.verification, v.note from studio.news_event_version v join studio.workspace h using(workspace_id) where v.seq <= h.head_seq order by v.workspace_id, v.root_id, v.seq desc;
grant select on api.current_news_event to authenticated;
create view api.current_news_exposure with (security_invoker=true) as select distinct on (v.workspace_id, v.run_id, v.root_id) v.workspace_id, v.run_id, v.root_id, v.seq::text as seq, v.prior_object_seq::text as prior_object_seq, v.news_event_id, v.news_event_seq::text as news_event_seq, v.classification, v.time_delta_seconds::text as time_delta_seconds, v.pre_release_pnl::text as pre_release_pnl, v.pnl_currency, v.evaluation_basis, v.note, v.state from studio.news_exposure_version v join studio.backtest_run h using(workspace_id,run_id) where h.state in ('ready','archived') and v.seq <= h.head_seq order by v.workspace_id, v.run_id, v.root_id, v.seq desc;
grant select on api.current_news_exposure to authenticated;
create view api.cleaned_actual_trade with (security_invoker=true) as
select t.* from api.actual_trade t
where not exists (
  select 1 from studio.review_decision d
  join api.current_review_decision v on (d.workspace_id,d.run_id,d.id)=(v.workspace_id,v.run_id,v.root_id)
  where d.workspace_id=t.workspace_id and d.run_id=t.run_id and d.trade_id=t.id
  and d.purpose='cleaned_baseline' and v.status='active' and v.disposition='exclude'
);
grant select on api.cleaned_actual_trade to authenticated;
commit;
