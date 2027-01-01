-- DESIGN DRAFT; non-production only.

begin;

create table studio.workspace (
  workspace_id uuid not null,
  label text not null,
  status text not null default 'active',
  created_at studio.instant not null default now(),
  head_seq bigint not null default 0,
  head_commit_seq bigint generated always as (nullif(head_seq,0)) stored,
  primary key (workspace_id),
  check (status in ('active', 'archived')),
  check (head_seq >= 0)
);

create table studio.workspace_preference (
  workspace_id uuid not null,
  display_timezone text not null default 'UTC',
  settings jsonb not null default '{}'::jsonb,
  updated_at studio.instant not null default now(),
  primary key (workspace_id),
  check (jsonb_typeof(settings) = 'object')
);

create table studio.project (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  name text not null,
  description text,
  status text not null default 'active',
  created_at studio.instant not null default now(),
  archived_at studio.instant,
  primary key (workspace_id, id),
  check (length(trim(name)) > 0),
  check (status in ('active', 'archived')),
  check ((status = 'archived') = (archived_at is not null))
);

create table studio.instrument (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  canonical_key text not null,
  symbol text not null,
  asset_class text not null,
  base_asset text,
  quote_asset text,
  settlement_currency studio.currency,
  primary key (workspace_id, id),
  unique (workspace_id, canonical_key)
);

create table studio.market_provider (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  provider_key text not null,
  name text not null,
  feed_identity text not null,
  primary key (workspace_id, id),
  unique (workspace_id, provider_key)
);

create table studio.instrument_spec_version (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  instrument_id uuid not null,
  provider_id uuid not null,
  source_symbol text not null,
  version_label text not null,
  price_digits smallint,
  tick_size studio.exact,
  pip_size studio.exact,
  units_per_lot studio.exact,
  min_units studio.exact,
  unit_step studio.exact,
  effective_at studio.instant,
  provenance jsonb not null,
  primary key (workspace_id, id),
  unique (workspace_id, provider_id, source_symbol, version_label),
  unique (workspace_id, instrument_id, id),
  unique (workspace_id, provider_id, id),
  check (price_digits between 0 and 12),
  check (tick_size > 0),
  check (pip_size > 0),
  check (units_per_lot > 0),
  check (min_units > 0),
  check (unit_step > 0),
  check (jsonb_typeof(provenance) = 'object')
);

create table studio.session_calendar_version (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  calendar_key text not null,
  version_label text not null,
  timezone_name text not null,
  day_boundary text not null,
  week_boundary text not null,
  schedule jsonb not null,
  digest studio.sha256 not null,
  provenance jsonb not null,
  primary key (workspace_id, id),
  unique (workspace_id, calendar_key, version_label),
  check (jsonb_typeof(schedule) = 'object'),
  check (jsonb_typeof(provenance) = 'object')
);

create table studio.session_exception (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  calendar_id uuid not null,
  starts_at studio.instant not null,
  ends_at studio.instant not null,
  kind text not null,
  evidence jsonb not null,
  primary key (workspace_id, id),
  check (starts_at < ends_at),
  check (kind in ('closed', 'open', 'modified')),
  check (jsonb_typeof(evidence) = 'object')
);

create table studio.strategy (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  name text not null,
  description text,
  author text,
  provenance jsonb not null default '{}'::jsonb,
  primary key (workspace_id, id),
  check (jsonb_typeof(provenance) = 'object')
);

create table studio.strategy_version (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  strategy_id uuid not null,
  version_label text not null,
  effective_at studio.instant,
  status text not null,
  rules_digest studio.sha256 not null,
  source_refs jsonb not null,
  primary key (workspace_id, id),
  unique (workspace_id, strategy_id, version_label),
  unique (workspace_id, strategy_id, id),
  check (status in ('draft', 'approved', 'superseded')),
  check (jsonb_typeof(source_refs) = 'array')
);

create table studio.strategy_step (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  strategy_version_id uuid not null,
  step_no smallint not null,
  title text not null,
  confirmed_text text,
  clarification_status text not null,
  source_ref text,
  primary key (workspace_id, id),
  unique (workspace_id, strategy_version_id, step_no),
  unique (workspace_id, strategy_version_id, id),
  check (step_no > 0),
  check (clarification_status in ('confirmed', 'unconfirmed')),
  check (clarification_status <> 'confirmed' or confirmed_text is not null)
);

create table studio.backtest_run (
  workspace_id uuid not null,
  run_id uuid not null default gen_random_uuid(),
  project_id uuid not null,
  strategy_version_id uuid not null,
  instrument_spec_id uuid not null,
  calendar_id uuid not null,
  test_start studio.instant not null,
  test_end studio.instant not null,
  initial_balance studio.money not null,
  account_currency studio.currency not null,
  risk_basis text not null,
  risk_value studio.exact not null,
  rr_reward studio.exact not null,
  rr_risk studio.exact not null,
  leverage studio.exact,
  source_adapter text not null,
  workflow_version text not null default 'v1',
  experiment_kind text not null,
  predecessor_run_id uuid,
  state text not null default 'draft',
  head_seq bigint not null default 0,
  head_commit_seq bigint generated always as (nullif(head_seq,0)) stored,
  published_batch_id uuid,
  created_at studio.instant not null default now(),
  archived_at studio.instant,
  primary key (workspace_id, run_id),
  unique (workspace_id, run_id, strategy_version_id),
  unique (workspace_id, run_id, instrument_spec_id, calendar_id),
  unique (workspace_id, run_id, workflow_version),
  check (test_start < test_end),
  check (initial_balance > 0),
  check (risk_value > 0),
  check (risk_basis in ('percent', 'fixed_money')),
  check (risk_basis <> 'percent' or risk_value <= 100),
  check (rr_reward > 0),
  check (rr_risk > 0),
  check (leverage > 0),
  check (state in ('draft', 'ready', 'archived')),
  check (experiment_kind in ('original', 'independent_retest', 'rr_variant', 'reimport', 'other')),
  check (predecessor_run_id is distinct from run_id),
  check (head_seq >= 0),
  check ((state in ('ready','archived')) = (published_batch_id is not null)),
  check ((state = 'archived') = (archived_at is not null))
);

commit;
