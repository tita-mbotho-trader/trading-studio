-- DESIGN DRAFT; non-production only.

begin;

create table studio.import_batch (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  intent_token uuid not null,
  adapter text not null,
  adapter_version text not null,
  contract_version text not null,
  manifest_digest studio.sha256 not null,
  target_run_id uuid not null,
  state text not null default 'staging',
  expected_counts jsonb not null,
  actual_counts jsonb,
  created_at studio.instant not null default now(),
  finalized_at studio.instant,
  primary key (workspace_id, id),
  unique (workspace_id, intent_token),
  unique (workspace_id, target_run_id, id),
  check (state in ('staging', 'validated', 'committed', 'failed', 'aborted')),
  check (jsonb_typeof(expected_counts) = 'object'),
  check (jsonb_typeof(actual_counts) = 'object'),
  check ((state = 'committed') = (finalized_at is not null))
);

create table studio.source_artifact (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  staging_batch_id uuid not null,
  filename text not null,
  kind text not null,
  mime_type text not null,
  size_bytes bigint,
  digest studio.sha256,
  verification text not null,
  object_path text,
  format_version text not null,
  state text not null,
  created_at studio.instant not null default now(),
  primary key (workspace_id, id),
  unique (workspace_id, object_path),
  check (size_bytes >= 0),
  check (verification in ('client_digest', 'server_verified', 'unavailable')),
  check (state in ('staged', 'committed', 'missing', 'retired')),
  check ((state = 'missing' and object_path is null) or (state <> 'missing' and object_path is not null and object_path = workspace_id::text || '/' || staging_batch_id::text || '/' || id::text and size_bytes is not null and digest is not null))
);

create table studio.import_artifact (
  workspace_id uuid not null,
  batch_id uuid not null,
  artifact_id uuid not null,
  role text not null,
  required boolean not null default true,
  integrity_status text not null,
  primary key (workspace_id, batch_id, artifact_id, role)
);

create table studio.import_issue (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  batch_id uuid not null,
  severity text not null,
  code text not null,
  source_locator text,
  observed jsonb,
  expected jsonb,
  resolution text,
  status text not null,
  primary key (workspace_id, id),
  check (severity in ('blocking', 'warning', 'info')),
  check (status in ('open', 'acknowledged', 'resolved'))
);

create table studio.staged_chunk (
  workspace_id uuid not null,
  batch_id uuid not null,
  kind text not null,
  chunk_no integer not null,
  record_count integer not null,
  payload_digest studio.sha256 not null,
  payload jsonb not null,
  primary key (workspace_id, batch_id, kind, chunk_no),
  check (chunk_no >= 0),
  check (record_count between 1 and 1000),
  check (case when jsonb_typeof(payload) = 'array' then jsonb_array_length(payload) = record_count else false end)
);

create table studio.source_record (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  run_id uuid not null,
  batch_id uuid not null,
  artifact_id uuid not null,
  artifact_role text not null,
  record_type text not null,
  native_locator text not null,
  native_id text,
  source_time_raw text,
  payload jsonb,
  provenance_kind text not null,
  primary key (workspace_id, id),
  unique (workspace_id, batch_id, artifact_id, record_type, native_locator),
  unique (workspace_id, batch_id, id),
  unique (workspace_id, run_id, id)
);

create table studio.run_artifact (
  workspace_id uuid not null,
  run_id uuid not null,
  artifact_id uuid not null,
  role text not null,
  primary key (workspace_id, run_id, artifact_id, role)
);

create table studio.dataset_version (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  provider_id uuid not null,
  instrument_spec_id uuid not null,
  calendar_id uuid not null,
  timeframe text not null,
  offer_side text not null,
  requested_start studio.instant not null,
  requested_end studio.instant not null,
  observed_start studio.instant,
  observed_end studio.instant,
  content_digest studio.sha256 not null,
  derivation_kind text not null,
  algorithm_version text,
  state text not null,
  primary key (workspace_id, id),
  unique (workspace_id, provider_id, instrument_spec_id, calendar_id, timeframe, offer_side, requested_start, requested_end, content_digest),
  unique (workspace_id, id, instrument_spec_id, calendar_id, timeframe, offer_side),
  check (requested_start < requested_end),
  check ((observed_start is null) = (observed_end is null)),
  check (observed_start < observed_end),
  check (timeframe in ('M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1')),
  check (offer_side in ('BID', 'ASK', 'MID', 'LAST')),
  check (derivation_kind in ('source', 'aggregated')),
  check (derivation_kind <> 'aggregated' or algorithm_version is not null),
  check (state in ('published', 'retired'))
);

create table studio.dataset_artifact (
  workspace_id uuid not null,
  dataset_id uuid not null,
  artifact_id uuid not null,
  role text not null,
  parser_version text not null,
  locator text,
  primary key (workspace_id, dataset_id, artifact_id, role)
);

create table studio.dataset_derivation (
  workspace_id uuid not null,
  parent_dataset_id uuid not null,
  child_dataset_id uuid not null,
  algorithm_version text not null,
  evidence jsonb not null,
  primary key (workspace_id, parent_dataset_id, child_dataset_id),
  check (parent_dataset_id <> child_dataset_id),
  check (jsonb_typeof(evidence) = 'object')
);

create table studio.market_bar (
  workspace_id uuid not null,
  dataset_id uuid not null,
  bar_start studio.instant not null,
  bar_end studio.instant not null,
  known_at studio.instant,
  open studio.exact not null,
  high studio.exact not null,
  low studio.exact not null,
  close studio.exact not null,
  volume studio.exact,
  volume_unit text,
  quality text not null,
  source_locator text,
  primary key (workspace_id, dataset_id, bar_start),
  check (bar_start < bar_end),
  check (high >= greatest(open,close,low)),
  check (low <= least(open,close,high)),
  check (volume >= 0),
  check ((volume is null) = (volume_unit is null)),
  check (quality in ('complete', 'partial', 'uncertain')),
  check (quality <> 'complete' or (known_at is not null and known_at >= bar_end))
);

create table studio.coverage_interval (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  dataset_id uuid not null,
  starts_at studio.instant not null,
  ends_at studio.instant not null,
  classification text not null,
  method_version text not null,
  primary key (workspace_id, id),
  unique (workspace_id, dataset_id, starts_at, ends_at),
  check (starts_at < ends_at),
  check (classification in ('present', 'closed', 'missing', 'partial', 'uncertain'))
);

create table studio.run_dataset (
  workspace_id uuid not null,
  run_id uuid not null,
  dataset_id uuid not null,
  role text not null,
  instrument_spec_id uuid not null,
  calendar_id uuid not null,
  timeframe text not null,
  offer_side text not null,
  requested_start studio.instant,
  requested_end studio.instant,
  primary key (workspace_id, run_id, dataset_id, role),
  check (role in ('primary', 'context', 'research')),
  check ((requested_start is null) = (requested_end is null)),
  check (requested_start < requested_end)
);

create table studio.source_report (
  workspace_id uuid not null,
  run_id uuid not null,
  source_record_id uuid,
  currency studio.currency not null,
  raw_start text,
  raw_end text,
  initial_balance studio.money,
  initial_equity studio.money,
  final_balance studio.money,
  final_equity studio.money,
  turnover studio.money,
  reported_open_count integer,
  reported_closed_count integer,
  reported_totals jsonb not null,
  warnings jsonb not null,
  primary key (workspace_id, run_id),
  check (reported_open_count >= 0),
  check (reported_closed_count >= 0),
  check (jsonb_typeof(reported_totals) = 'object'),
  check (jsonb_typeof(warnings) = 'array')
);

create table studio.actual_trade (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  source_trade_key text not null,
  side text not null,
  opened_at studio.instant not null,
  closed_at studio.instant,
  entry_price studio.exact,
  summary_entry_price studio.exact,
  exit_price studio.exact,
  raw_quantity studio.exact,
  raw_unit text,
  normalized_units studio.exact,
  state text not null,
  reported_pnl studio.money,
  pnl_currency studio.currency,
  pnl_basis text not null,
  reported_pips studio.exact,
  exit_reason text,
  evidence_basis text not null,
  source_record_id uuid,
  primary key (workspace_id, run_id, id),
  unique (workspace_id, run_id, source_trade_key),
  check (side in ('buy', 'sell')),
  check (state in ('open', 'closed', 'uncertain')),
  check (closed_at >= opened_at),
  check (state <> 'closed' or closed_at is not null),
  check (state <> 'open' or closed_at is null),
  check (raw_quantity > 0),
  check (normalized_units > 0),
  check ((raw_quantity is null) = (raw_unit is null)),
  check ((reported_pnl is null) = (pnl_currency is null)),
  check (pnl_basis in ('gross', 'net', 'unknown')),
  check (evidence_basis in ('summary', 'fill_reconciled', 'partial', 'unknown'))
);

create table studio.execution_order (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  source_order_key text not null,
  order_type text not null,
  side text not null,
  requested_quantity studio.exact,
  quantity_unit text,
  requested_price studio.exact,
  submitted_at studio.instant,
  terminal_at studio.instant,
  state text not null,
  source_record_id uuid,
  primary key (workspace_id, run_id, id),
  unique (workspace_id, run_id, source_order_key),
  check (side in ('buy', 'sell')),
  check (requested_quantity > 0),
  check (terminal_at >= submitted_at),
  check ((requested_quantity is null) = (quantity_unit is null))
);

create table studio.execution_fill (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  source_fill_key text not null,
  order_id uuid,
  source_position_key text,
  occurred_at studio.instant not null,
  source_sequence bigint,
  side text not null,
  price studio.exact not null,
  quantity studio.exact not null,
  quantity_unit text not null,
  normalized_units studio.exact,
  fill_type text not null,
  source_record_id uuid,
  primary key (workspace_id, run_id, id),
  unique (workspace_id, run_id, source_fill_key),
  check (side in ('buy', 'sell')),
  check (quantity > 0),
  check (normalized_units > 0),
  check (source_sequence >= 0)
);

create table studio.trade_fill_allocation (
  workspace_id uuid not null,
  run_id uuid not null,
  trade_id uuid not null,
  fill_id uuid not null,
  role text not null,
  allocated_units studio.exact not null,
  method_version text not null,
  primary key (workspace_id, run_id, trade_id, fill_id, role),
  check (role in ('entry', 'exit')),
  check (allocated_units > 0)
);

create table studio.protective_event (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  trade_id uuid not null,
  kind text not null,
  action text not null,
  price studio.exact,
  occurred_at studio.instant not null,
  order_id uuid,
  fill_id uuid,
  source_sequence bigint,
  source_record_id uuid,
  primary key (workspace_id, run_id, id),
  check (kind in ('sl', 'tp')),
  check (action in ('set', 'modify', 'cancel', 'execute')),
  check (action not in ('set','modify') or price is not null)
);

create table studio.cash_event (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  source_cash_key text not null,
  trade_id uuid,
  occurred_at studio.instant not null,
  kind text not null,
  amount studio.money not null,
  currency studio.currency not null,
  availability text not null,
  embedded_in_trade_pnl boolean,
  source_description text,
  original_currency studio.currency,
  original_amount studio.money,
  conversion_rate studio.exact,
  conversion_source text,
  source_record_id uuid,
  primary key (workspace_id, run_id, id),
  unique (workspace_id, run_id, source_cash_key),
  check (kind in ('commission', 'swap', 'deposit', 'withdrawal', 'adjustment', 'other')),
  check (availability in ('reported', 'estimated', 'uncertain')),
  check ((original_currency is null) = (original_amount is null)),
  check (conversion_rate > 0)
);

create table studio.source_drawing (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  artifact_id uuid not null,
  artifact_role text not null,
  namespace text not null,
  native_key text not null,
  kind text not null,
  label text,
  style jsonb not null,
  captured_at studio.instant,
  historical_available_at studio.instant,
  availability text not null,
  is_locked boolean,
  is_hidden boolean,
  renderer_status text not null,
  raw_payload jsonb,
  source_record_id uuid,
  primary key (workspace_id, run_id, id),
  unique (workspace_id, run_id, artifact_id, namespace, native_key),
  check (jsonb_typeof(style) = 'object'),
  check (availability in ('verified', 'unknown', 'retrospective')),
  check (availability <> 'verified' or historical_available_at is not null),
  check (renderer_status in ('supported', 'unsupported', 'invalid_geometry'))
);

create table studio.source_drawing_anchor (
  workspace_id uuid not null,
  run_id uuid not null,
  drawing_id uuid not null,
  ordinal smallint not null,
  role text not null,
  anchor_time studio.instant,
  price studio.exact,
  primary key (workspace_id, run_id, drawing_id, ordinal),
  check (ordinal >= 0),
  check (anchor_time is not null or price is not null)
);

create table studio.source_position_plan (
  workspace_id uuid not null,
  run_id uuid not null,
  drawing_id uuid not null,
  side text not null,
  entry_price studio.exact,
  sl_price studio.exact,
  tp_price studio.exact,
  starts_at studio.instant,
  ends_at studio.instant,
  risk_basis text,
  risk_value studio.exact,
  reference_balance studio.money,
  reference_currency studio.currency,
  planned_units studio.exact,
  geometry_valid boolean not null,
  primary key (workspace_id, run_id, drawing_id),
  check (side in ('buy', 'sell')),
  check (not geometry_valid or (entry_price is not null and sl_price is not null and tp_price is not null and starts_at is not null and ends_at is not null and starts_at < ends_at and ((side = 'buy' and sl_price < entry_price and entry_price < tp_price) or (side='sell' and tp_price < entry_price and entry_price < sl_price)))),
  check (planned_units > 0)
);

create table studio.source_trade_drawing (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  trade_id uuid not null,
  drawing_id uuid not null,
  role text not null,
  association_kind text not null,
  confidence text not null,
  entry_diff_pips studio.exact,
  entry_inside_box boolean,
  method_version text not null,
  source_record_id uuid,
  primary key (workspace_id, run_id, id),
  unique (workspace_id, run_id, trade_id, drawing_id, role),
  unique (workspace_id, run_id, trade_id, id),
  check (entry_diff_pips >= 0)
);

create table studio.source_report_provenance (
  workspace_id uuid not null,
  run_id uuid not null,
  source_record_id uuid not null,
  role text not null,
  method_version text not null,
  primary key (workspace_id, run_id, source_record_id, role)
);

create table studio.actual_trade_provenance (
  workspace_id uuid not null,
  run_id uuid not null,
  target_id uuid not null,
  source_record_id uuid not null,
  role text not null,
  method_version text not null,
  primary key (workspace_id, run_id, target_id, source_record_id, role)
);

create table studio.execution_order_provenance (
  workspace_id uuid not null,
  run_id uuid not null,
  target_id uuid not null,
  source_record_id uuid not null,
  role text not null,
  method_version text not null,
  primary key (workspace_id, run_id, target_id, source_record_id, role)
);

create table studio.execution_fill_provenance (
  workspace_id uuid not null,
  run_id uuid not null,
  target_id uuid not null,
  source_record_id uuid not null,
  role text not null,
  method_version text not null,
  primary key (workspace_id, run_id, target_id, source_record_id, role)
);

create table studio.protective_event_provenance (
  workspace_id uuid not null,
  run_id uuid not null,
  target_id uuid not null,
  source_record_id uuid not null,
  role text not null,
  method_version text not null,
  primary key (workspace_id, run_id, target_id, source_record_id, role)
);

create table studio.cash_event_provenance (
  workspace_id uuid not null,
  run_id uuid not null,
  target_id uuid not null,
  source_record_id uuid not null,
  role text not null,
  method_version text not null,
  primary key (workspace_id, run_id, target_id, source_record_id, role)
);

create table studio.source_drawing_provenance (
  workspace_id uuid not null,
  run_id uuid not null,
  target_id uuid not null,
  source_record_id uuid not null,
  role text not null,
  method_version text not null,
  primary key (workspace_id, run_id, target_id, source_record_id, role)
);

create table studio.source_trade_drawing_provenance (
  workspace_id uuid not null,
  run_id uuid not null,
  target_id uuid not null,
  source_record_id uuid not null,
  role text not null,
  method_version text not null,
  primary key (workspace_id, run_id, target_id, source_record_id, role)
);

commit;
