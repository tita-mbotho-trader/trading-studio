-- DESIGN DRAFT; non-production only.

begin;

create table studio.review_commit (
  workspace_id uuid not null,
  run_id uuid not null,
  seq bigint not null,
  prior_seq bigint,
  intent_token uuid not null,
  payload_digest studio.sha256 not null,
  actor_id uuid not null,
  committed_at studio.instant not null default now(),
  origin text not null,
  reason text not null,
  primary key (workspace_id, run_id, seq),
  unique (workspace_id, run_id, intent_token),
  check (seq > 0),
  check ((seq = 1 and prior_seq is null) or (seq > 1 and prior_seq = seq - 1 and prior_seq is not null)),
  check (actor_id = workspace_id),
  check (origin in ('manual', 'import', 'mentor_update', 'restore'))
);

create table studio.workspace_commit (
  workspace_id uuid not null,
  seq bigint not null,
  prior_seq bigint,
  intent_token uuid not null,
  payload_digest studio.sha256 not null,
  actor_id uuid not null,
  committed_at studio.instant not null default now(),
  origin text not null,
  reason text not null,
  primary key (workspace_id, seq),
  unique (workspace_id, intent_token),
  check (seq > 0),
  check ((seq = 1 and prior_seq is null) or (seq > 1 and prior_seq = seq - 1 and prior_seq is not null)),
  check (actor_id = workspace_id),
  check (origin in ('manual', 'import', 'mentor_update', 'restore'))
);

create table studio.review_week (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  week_start studio.instant not null,
  week_end studio.instant not null,
  week_index integer not null,
  created_seq bigint not null,
  primary key (workspace_id, run_id, id),
  unique (workspace_id, run_id, week_start),
  unique (workspace_id, run_id, week_index),
  check (week_start < week_end),
  check (week_index > 0)
);

create table studio.review_week_version (
  workspace_id uuid not null,
  run_id uuid not null,
  root_id uuid not null,
  seq bigint not null,
  prior_object_seq bigint,
  state text not null,
  preparation_status text not null,
  summary text,
  completed_at studio.instant,
  evidence_cutoff studio.instant,
  historical_available_at studio.instant,
  disclosure_class text not null,
  primary key (workspace_id, run_id, root_id, seq),
  check (state in ('draft', 'in_review', 'reviewed', 'reopened', 'retired')),
  check (disclosure_class in ('original_verified', 'original_unknown', 'cutoff_reconstruction', 'retrospective')),
  check (prior_object_seq < seq)
);

create table studio.trade_review (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  trade_id uuid not null,
  week_id uuid not null,
  created_seq bigint not null,
  primary key (workspace_id, run_id, id),
  unique (workspace_id, run_id, trade_id),
  unique (workspace_id, run_id, id, trade_id),
  unique (workspace_id, run_id, week_id, id)
);

create table studio.trade_review_version (
  workspace_id uuid not null,
  run_id uuid not null,
  root_id uuid not null,
  seq bigint not null,
  prior_object_seq bigint,
  trade_id uuid not null,
  state text not null,
  setup_classification text not null,
  rationale text,
  strengths text,
  errors text,
  selected_position_id uuid,
  selected_position_seq bigint,
  selected_source_association_id uuid,
  evidence_cutoff studio.instant,
  historical_available_at studio.instant,
  disclosure_class text not null,
  primary key (workspace_id, run_id, root_id, seq),
  check (state in ('draft', 'in_review', 'reviewed', 'reopened', 'retired')),
  check (disclosure_class in ('original_verified', 'original_unknown', 'cutoff_reconstruction', 'retrospective')),
  check ((selected_position_id is null) = (selected_position_seq is null)),
  check (selected_position_seq <= seq),
  check (setup_classification in ('valid', 'invalid', 'uncertain', 'no_entry', 'unassessed')),
  check (setup_classification <> 'no_entry' or selected_position_id is null),
  check (prior_object_seq < seq)
);

create table studio.missed_opportunity (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  week_id uuid not null,
  created_seq bigint not null,
  primary key (workspace_id, run_id, id),
  unique (workspace_id, run_id, week_id, id)
);

create table studio.missed_opportunity_version (
  workspace_id uuid not null,
  run_id uuid not null,
  root_id uuid not null,
  seq bigint not null,
  prior_object_seq bigint,
  state text not null,
  observed_at studio.instant,
  rationale text not null,
  selected_position_id uuid,
  selected_position_seq bigint,
  evidence_cutoff studio.instant,
  historical_available_at studio.instant,
  disclosure_class text not null,
  primary key (workspace_id, run_id, root_id, seq),
  check (state in ('draft', 'in_review', 'reviewed', 'reopened', 'retired')),
  check (disclosure_class in ('original_verified', 'original_unknown', 'cutoff_reconstruction', 'retrospective')),
  check ((selected_position_id is null) = (selected_position_seq is null)),
  check (selected_position_seq <= seq),
  check (prior_object_seq < seq)
);

create table studio.mentor_position (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  trade_review_id uuid,
  missed_id uuid,
  origin text not null,
  created_seq bigint not null,
  primary key (workspace_id, run_id, id),
  unique (workspace_id, run_id, trade_review_id, id),
  unique (workspace_id, run_id, missed_id, id),
  check (num_nonnulls(trade_review_id,missed_id) = 1),
  check (origin in ('mentor', 'owner'))
);

create table studio.mentor_position_version (
  workspace_id uuid not null,
  run_id uuid not null,
  root_id uuid not null,
  seq bigint not null,
  prior_object_seq bigint,
  state text not null,
  side text not null,
  entry_at studio.instant,
  entry_price studio.exact,
  sl_price studio.exact,
  tp_price studio.exact,
  display_end studio.instant,
  planned_units studio.exact,
  risk_budget studio.money,
  risk_currency studio.currency,
  rationale text,
  exit_at studio.instant,
  exit_price studio.exact,
  outcome_status text not null,
  outcome_method text,
  hypothetical_pnl studio.money,
  pnl_currency studio.currency,
  assumptions jsonb not null,
  evidence_cutoff studio.instant,
  historical_available_at studio.instant,
  disclosure_class text not null,
  primary key (workspace_id, run_id, root_id, seq),
  check (state in ('draft', 'in_review', 'reviewed', 'reopened', 'retired')),
  check (side in ('buy', 'sell')),
  check (disclosure_class in ('original_verified', 'original_unknown', 'cutoff_reconstruction', 'retrospective')),
  check (state not in ('reviewed','in_review') or (entry_at is not null and entry_price is not null and sl_price is not null and tp_price is not null and ((side='buy' and sl_price < entry_price and entry_price < tp_price) or (side='sell' and tp_price < entry_price and entry_price < sl_price)))),
  check (display_end >= entry_at),
  check (exit_at >= entry_at),
  check (planned_units > 0),
  check (risk_budget >= 0),
  check ((risk_budget is null) = (risk_currency is null)),
  check ((hypothetical_pnl is null) = (pnl_currency is null)),
  check (outcome_status in ('unassessed', 'estimated', 'ambiguous', 'unavailable', 'no_exit')),
  check (jsonb_typeof(assumptions) = 'object'),
  check (prior_object_seq < seq)
);

create table studio.zone_set (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  week_id uuid not null,
  purpose_key text not null,
  created_seq bigint not null,
  primary key (workspace_id, run_id, id),
  unique (workspace_id, run_id, week_id, purpose_key),
  unique (workspace_id, run_id, week_id, id)
);

create table studio.zone_set_version (
  workspace_id uuid not null,
  run_id uuid not null,
  root_id uuid not null,
  seq bigint not null,
  prior_object_seq bigint,
  context_start studio.instant not null,
  context_end studio.instant not null,
  evidence_cutoff studio.instant not null,
  coverage_status text not null,
  method_version text not null,
  state text not null,
  completed_at studio.instant,
  primary key (workspace_id, run_id, root_id, seq),
  check (context_start < context_end),
  check (context_end = evidence_cutoff),
  check (state in ('draft', 'in_review', 'reviewed', 'reopened', 'retired')),
  check (coverage_status in ('complete', 'incomplete', 'uncertain')),
  check (prior_object_seq < seq)
);

create table studio.zone_set_dataset (
  workspace_id uuid not null,
  run_id uuid not null,
  set_id uuid not null,
  set_seq bigint not null,
  dataset_id uuid not null,
  dataset_role text not null,
  primary key (workspace_id, run_id, set_id, set_seq, dataset_id, dataset_role)
);

create table studio.zone_level (
  workspace_id uuid not null,
  run_id uuid not null,
  set_id uuid not null,
  set_seq bigint not null,
  level_key uuid not null,
  tier text not null,
  price studio.exact not null,
  band_low studio.exact,
  band_high studio.exact,
  lower_primary_key uuid,
  upper_primary_key uuid,
  ordinal integer not null,
  label text,
  rationale text,
  primary key (workspace_id, run_id, set_id, set_seq, level_key),
  unique (workspace_id, run_id, set_id, set_seq, ordinal),
  check (tier in ('primary', 'secondary')),
  check (ordinal >= 0),
  check ((band_low is null) = (band_high is null)),
  check (band_low <= price and price <= band_high),
  check (tier <> 'primary' or num_nonnulls(lower_primary_key,upper_primary_key) = 0),
  check ((lower_primary_key is null) = (upper_primary_key is null)),
  check (lower_primary_key <> upper_primary_key),
  check (level_key is distinct from lower_primary_key and level_key is distinct from upper_primary_key)
);

create table studio.zone_evidence (
  workspace_id uuid not null,
  run_id uuid not null,
  set_id uuid not null,
  set_seq bigint not null,
  level_key uuid not null,
  id uuid not null default gen_random_uuid(),
  dataset_id uuid not null,
  dataset_role text not null,
  bar_start studio.instant,
  observed_at studio.instant not null,
  price studio.exact,
  kind text not null,
  rationale text,
  availability text not null,
  primary key (workspace_id, run_id, set_id, set_seq, level_key, id)
);

create table studio.drawing (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  week_id uuid not null,
  trade_review_id uuid,
  missed_id uuid,
  copied_source_id uuid,
  layer text not null,
  origin text not null,
  created_seq bigint not null,
  primary key (workspace_id, run_id, id),
  check (num_nonnulls(trade_review_id,missed_id) <= 1),
  check (origin in ('owner', 'mentor')),
  check (layer in ('owner_analysis', 'mentor_analysis', 'research'))
);

create table studio.drawing_version (
  workspace_id uuid not null,
  run_id uuid not null,
  root_id uuid not null,
  seq bigint not null,
  prior_object_seq bigint,
  kind text not null,
  state text not null,
  style jsonb not null,
  label text,
  is_locked boolean not null default false,
  is_hidden boolean not null default false,
  mentor_position_id uuid,
  mentor_position_seq bigint,
  zone_set_id uuid,
  zone_set_seq bigint,
  level_key uuid,
  evidence_cutoff studio.instant,
  historical_available_at studio.instant,
  disclosure_class text not null,
  primary key (workspace_id, run_id, root_id, seq),
  check (kind in ('horizontal', 'trendline', 'rectangle', 'position_ref', 'zone_ref')),
  check (state in ('draft', 'in_review', 'reviewed', 'reopened', 'retired')),
  check (jsonb_typeof(style) = 'object'),
  check (disclosure_class in ('original_verified', 'original_unknown', 'cutoff_reconstruction', 'retrospective')),
  check ((kind = 'position_ref' and num_nonnulls(mentor_position_id,mentor_position_seq)=2 and num_nonnulls(zone_set_id,zone_set_seq,level_key)=0) or (kind = 'zone_ref' and num_nonnulls(zone_set_id,zone_set_seq,level_key)=3 and num_nonnulls(mentor_position_id,mentor_position_seq)=0) or (kind not in ('position_ref','zone_ref') and num_nonnulls(mentor_position_id,mentor_position_seq,zone_set_id,zone_set_seq,level_key)=0)),
  check (mentor_position_seq <= seq),
  check (zone_set_seq <= seq),
  check (prior_object_seq < seq)
);

create table studio.drawing_anchor (
  workspace_id uuid not null,
  run_id uuid not null,
  drawing_id uuid not null,
  drawing_seq bigint not null,
  ordinal smallint not null,
  role text not null,
  anchor_time studio.instant,
  price studio.exact,
  primary key (workspace_id, run_id, drawing_id, drawing_seq, ordinal),
  check (ordinal >= 0),
  check (anchor_time is not null or price is not null)
);

create table studio.drawing_evidence (
  workspace_id uuid not null,
  run_id uuid not null,
  drawing_id uuid not null,
  drawing_seq bigint not null,
  id uuid not null default gen_random_uuid(),
  dataset_id uuid,
  dataset_role text,
  bar_start studio.instant,
  source_record_id uuid,
  observed_at studio.instant,
  price studio.exact,
  availability text not null,
  rationale text,
  primary key (workspace_id, run_id, drawing_id, drawing_seq, id),
  check ((dataset_id is null) = (dataset_role is null)),
  check (bar_start is null or dataset_id is not null),
  check (num_nonnulls(dataset_id,source_record_id) = 1)
);

create table studio.run_checkpoint (
  workspace_id uuid not null,
  run_id uuid not null,
  stage_no smallint not null,
  week_id uuid,
  trade_review_id uuid,
  view_mode text not null,
  cutoff studio.instant,
  timeframe text,
  visible_start studio.instant,
  visible_end studio.instant,
  saved_seq bigint not null,
  saved_commit_seq bigint generated always as (nullif(saved_seq,0)) stored,
  write_token uuid not null,
  updated_at studio.instant not null default now(),
  primary key (workspace_id, run_id),
  check (stage_no between 1 and 7),
  check (view_mode in ('preparation', 'at_entry', 'comparison', 'retrospective')),
  check (view_mode <> 'at_entry' or cutoff is not null),
  check (visible_start < visible_end),
  check (saved_seq >= 0),
  check (trade_review_id is null or week_id is not null)
);

create table studio.review_decision (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  trade_id uuid,
  drawing_id uuid,
  order_id uuid,
  cash_event_id uuid,
  purpose text not null,
  created_seq bigint not null,
  primary key (workspace_id, run_id, id),
  check (num_nonnulls(trade_id,drawing_id,order_id,cash_event_id) = 1)
);

create table studio.review_decision_version (
  workspace_id uuid not null,
  run_id uuid not null,
  root_id uuid not null,
  seq bigint not null,
  prior_object_seq bigint,
  disposition text not null,
  reason text not null,
  related_decision_id uuid,
  status text not null,
  evidence jsonb not null,
  primary key (workspace_id, run_id, root_id, seq),
  check (disposition in ('include', 'exclude')),
  check (status in ('active', 'retired')),
  check (jsonb_typeof(evidence) = 'object'),
  check (prior_object_seq < seq)
);

create table studio.cost_allocation (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  cash_event_id uuid not null,
  created_seq bigint not null,
  primary key (workspace_id, run_id, id),
  unique (workspace_id, run_id, cash_event_id)
);

create table studio.cost_allocation_version (
  workspace_id uuid not null,
  run_id uuid not null,
  root_id uuid not null,
  seq bigint not null,
  prior_object_seq bigint,
  currency studio.currency not null,
  method_version text not null,
  assumptions jsonb not null,
  status text not null,
  primary key (workspace_id, run_id, root_id, seq),
  check (jsonb_typeof(assumptions) = 'object'),
  check (status in ('draft', 'estimated', 'verified', 'retired')),
  check (prior_object_seq < seq)
);

create table studio.cost_allocation_item (
  workspace_id uuid not null,
  run_id uuid not null,
  allocation_id uuid not null,
  allocation_seq bigint not null,
  id uuid not null default gen_random_uuid(),
  trade_id uuid,
  item_kind text not null,
  amount studio.money not null,
  basis_units studio.exact,
  weight studio.exact,
  estimation_status text not null,
  primary key (workspace_id, run_id, allocation_id, allocation_seq, id),
  check (item_kind in ('attributed', 'residual', 'unallocated')),
  check ((item_kind = 'attributed') = (trade_id is not null)),
  check (basis_units >= 0),
  check (weight between 0 and 1),
  check (estimation_status in ('estimated', 'reported', 'unknown'))
);

create table studio.mentorship_stage_definition (
  workflow_version text not null,
  stage_no smallint not null,
  meaning text not null,
  primary key (workflow_version, stage_no),
  check (stage_no between 1 and 7)
);

create table studio.run_stage (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  workflow_version text not null,
  stage_no smallint not null,
  created_seq bigint not null,
  primary key (workspace_id, run_id, id),
  unique (workspace_id, run_id, workflow_version, stage_no),
  check (stage_no between 1 and 7)
);

create table studio.run_stage_version (
  workspace_id uuid not null,
  run_id uuid not null,
  root_id uuid not null,
  seq bigint not null,
  prior_object_seq bigint,
  state text not null,
  summary text,
  completed_at studio.instant,
  related_retest_run_id uuid,
  reason text,
  primary key (workspace_id, run_id, root_id, seq),
  check (state in ('not_started', 'in_progress', 'completed', 'reopened', 'blocked')),
  check (prior_object_seq < seq)
);

create table studio.strategy_step_assessment (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  strategy_version_id uuid not null,
  step_id uuid not null,
  trade_review_id uuid,
  created_seq bigint not null,
  primary key (workspace_id, run_id, id)
);

create table studio.strategy_step_assessment_version (
  workspace_id uuid not null,
  run_id uuid not null,
  root_id uuid not null,
  seq bigint not null,
  prior_object_seq bigint,
  answer text not null,
  rationale text,
  evidence jsonb not null,
  primary key (workspace_id, run_id, root_id, seq),
  check (answer in ('met', 'not_met', 'uncertain', 'not_applicable')),
  check (jsonb_typeof(evidence) = 'object'),
  check (prior_object_seq < seq)
);

create table studio.run_lesson (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  week_id uuid,
  trade_review_id uuid,
  category text not null,
  created_seq bigint not null,
  primary key (workspace_id, run_id, id),
  check (trade_review_id is null or week_id is not null),
  check (category in ('technical', 'execution', 'risk', 'psychology', 'news', 'other'))
);

create table studio.run_checklist (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  week_id uuid,
  lesson_id uuid,
  created_seq bigint not null,
  primary key (workspace_id, run_id, id),
  check (num_nonnulls(week_id,lesson_id) <= 1)
);

create table studio.run_lesson_version (
  workspace_id uuid not null,
  run_id uuid not null,
  root_id uuid not null,
  seq bigint not null,
  prior_object_seq bigint,
  title text not null,
  observation text not null,
  evidence jsonb not null,
  classification text not null,
  improvement_action text,
  state text not null,
  primary key (workspace_id, run_id, root_id, seq),
  check (jsonb_typeof(evidence) = 'object'),
  check (classification in ('good_practice', 'mistake', 'finding')),
  check (state in ('active', 'retired')),
  check (prior_object_seq < seq)
);

create table studio.run_checklist_version (
  workspace_id uuid not null,
  run_id uuid not null,
  root_id uuid not null,
  seq bigint not null,
  prior_object_seq bigint,
  title text not null,
  purpose text,
  state text not null,
  primary key (workspace_id, run_id, root_id, seq),
  check (state in ('active', 'retired')),
  check (prior_object_seq < seq)
);

create table studio.run_checklist_item (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  checklist_id uuid not null,
  created_seq bigint not null,
  primary key (workspace_id, run_id, id)
);

create table studio.run_checklist_item_version (
  workspace_id uuid not null,
  run_id uuid not null,
  root_id uuid not null,
  seq bigint not null,
  prior_object_seq bigint,
  ordinal integer not null,
  content text not null,
  is_complete boolean not null,
  completed_at studio.instant,
  state text not null,
  primary key (workspace_id, run_id, root_id, seq),
  check (ordinal >= 0),
  check ((is_complete) = (completed_at is not null)),
  check (state in ('active', 'retired')),
  check (prior_object_seq < seq)
);

create table studio.workspace_lesson (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  strategy_version_id uuid,
  project_id uuid,
  category text not null,
  cited_run_id uuid,
  cited_review_id uuid,
  created_seq bigint not null,
  primary key (workspace_id, id),
  check (num_nonnulls(strategy_version_id,project_id) <= 1),
  check (cited_review_id is null or cited_run_id is not null),
  check (category in ('technical', 'execution', 'risk', 'psychology', 'news', 'other'))
);

create table studio.workspace_checklist (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  lesson_id uuid,
  strategy_version_id uuid,
  created_seq bigint not null,
  primary key (workspace_id, id),
  check (num_nonnulls(lesson_id,strategy_version_id) <= 1)
);

create table studio.workspace_lesson_version (
  workspace_id uuid not null,
  root_id uuid not null,
  seq bigint not null,
  prior_object_seq bigint,
  title text not null,
  observation text not null,
  evidence jsonb not null,
  classification text not null,
  improvement_action text,
  state text not null,
  primary key (workspace_id, root_id, seq),
  check (jsonb_typeof(evidence) = 'object'),
  check (classification in ('good_practice', 'mistake', 'finding')),
  check (state in ('active', 'retired')),
  check (prior_object_seq < seq)
);

create table studio.workspace_checklist_version (
  workspace_id uuid not null,
  root_id uuid not null,
  seq bigint not null,
  prior_object_seq bigint,
  title text not null,
  purpose text,
  state text not null,
  primary key (workspace_id, root_id, seq),
  check (state in ('active', 'retired')),
  check (prior_object_seq < seq)
);

create table studio.workspace_checklist_item (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  checklist_id uuid not null,
  created_seq bigint not null,
  primary key (workspace_id, id)
);

create table studio.workspace_checklist_item_version (
  workspace_id uuid not null,
  root_id uuid not null,
  seq bigint not null,
  prior_object_seq bigint,
  ordinal integer not null,
  content text not null,
  is_complete boolean not null,
  completed_at studio.instant,
  state text not null,
  primary key (workspace_id, root_id, seq),
  check (ordinal >= 0),
  check ((is_complete) = (completed_at is not null)),
  check (state in ('active', 'retired')),
  check (prior_object_seq < seq)
);

create table studio.news_event (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  source_key text,
  source_namespace text not null,
  created_seq bigint not null,
  primary key (workspace_id, id),
  unique (workspace_id, source_namespace, source_key)
);

create table studio.news_event_version (
  workspace_id uuid not null,
  root_id uuid not null,
  seq bigint not null,
  prior_object_seq bigint,
  title text not null,
  currency studio.currency not null,
  scheduled_at studio.instant,
  released_at studio.instant,
  time_precision text not null,
  source_url text not null,
  verified_at studio.instant,
  verification text not null,
  note text,
  primary key (workspace_id, root_id, seq),
  check (num_nonnulls(scheduled_at,released_at) >= 1),
  check (verification in ('verified', 'unverified', 'uncertain')),
  check (verification <> 'verified' or verified_at is not null),
  check (prior_object_seq < seq)
);

create table studio.news_exposure (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  trade_id uuid not null,
  news_event_id uuid not null,
  created_seq bigint not null,
  primary key (workspace_id, run_id, id),
  unique (workspace_id, run_id, trade_id, news_event_id),
  unique (workspace_id, run_id, id, news_event_id)
);

create table studio.news_exposure_version (
  workspace_id uuid not null,
  run_id uuid not null,
  root_id uuid not null,
  seq bigint not null,
  prior_object_seq bigint,
  news_event_id uuid not null,
  news_event_seq bigint not null,
  classification text not null,
  time_delta_seconds bigint,
  pre_release_pnl studio.money,
  pnl_currency studio.currency,
  evaluation_basis jsonb not null,
  note text,
  state text not null,
  primary key (workspace_id, run_id, root_id, seq),
  check ((pre_release_pnl is null) = (pnl_currency is null)),
  check (jsonb_typeof(evaluation_basis) = 'object'),
  check (state in ('active', 'retired')),
  check (prior_object_seq < seq)
);

commit;
