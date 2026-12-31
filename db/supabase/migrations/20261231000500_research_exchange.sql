-- DESIGN DRAFT; non-production only.

begin;

create table studio.analysis_baseline (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  selection text not null,
  review_seq bigint,
  definition_version text not null,
  source_fingerprint studio.sha256 not null,
  input_digest studio.sha256 not null,
  assumptions jsonb not null,
  limitations jsonb not null,
  created_at studio.instant not null default now(),
  primary key (workspace_id, run_id, id),
  unique (workspace_id, run_id, input_digest),
  check (selection in ('original', 'cleaned', 'mentor', 'missed')),
  check ((selection = 'original' and review_seq is null) or (selection <> 'original' and review_seq is not null)),
  check (jsonb_typeof(assumptions) = 'object'),
  check (jsonb_typeof(limitations) = 'array')
);

create table studio.baseline_dataset (
  workspace_id uuid not null,
  run_id uuid not null,
  baseline_id uuid not null,
  dataset_id uuid not null,
  role text not null,
  primary key (workspace_id, run_id, baseline_id, dataset_id, role)
);

create table studio.research_scenario (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  baseline_id uuid not null,
  purpose text not null,
  created_seq bigint not null,
  primary key (workspace_id, run_id, id)
);

create table studio.scenario_version (
  workspace_id uuid not null,
  run_id uuid not null,
  root_id uuid not null,
  seq bigint not null,
  prior_object_seq bigint,
  title text not null,
  assumption_schema text not null,
  assumptions jsonb not null,
  method_version text not null,
  state text not null,
  computed_at studio.instant,
  primary key (workspace_id, run_id, root_id, seq),
  check (jsonb_typeof(assumptions) = 'object'),
  check (state in ('draft', 'estimated', 'unavailable', 'retired')),
  check (prior_object_seq < seq)
);

create table studio.scenario_trade_result (
  workspace_id uuid not null,
  run_id uuid not null,
  scenario_id uuid not null,
  scenario_seq bigint not null,
  trade_id uuid not null,
  treatment_key text not null,
  hypothetical_exit_at studio.instant,
  hypothetical_exit_price studio.exact,
  hypothetical_pnl studio.money,
  currency studio.currency,
  achieved_r studio.exact,
  status text not null,
  evidence jsonb not null,
  primary key (workspace_id, run_id, scenario_id, scenario_seq, trade_id, treatment_key),
  check ((hypothetical_pnl is null) = (currency is null)),
  check (status in ('estimated', 'ambiguous', 'unavailable', 'not_applicable')),
  check (jsonb_typeof(evidence) = 'object')
);

create table studio.analytic_snapshot (
  workspace_id uuid not null,
  run_id uuid not null,
  id uuid not null default gen_random_uuid(),
  baseline_id uuid not null,
  metric_version text not null,
  window_start studio.instant not null,
  window_end studio.instant not null,
  dependency_digest studio.sha256 not null,
  result jsonb not null,
  computed_at studio.instant not null default now(),
  primary key (workspace_id, run_id, id),
  unique (workspace_id, run_id, baseline_id, metric_version, window_start, window_end, dependency_digest),
  check (window_start < window_end),
  check (jsonb_typeof(result) = 'object')
);

create table studio.exchange_package (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  package_key uuid not null,
  kind text not null,
  contract_version text not null,
  target_project_id uuid,
  target_run_id uuid,
  base_seq bigint,
  manifest_digest studio.sha256 not null,
  source_fingerprint studio.sha256,
  artifact_id uuid,
  created_at studio.instant not null default now(),
  primary key (workspace_id, id),
  unique (workspace_id, package_key, manifest_digest),
  check (kind in ('context', 'mentor_update', 'project_backup', 'workspace_backup')),
  check (base_seq is null or (target_run_id is not null and base_seq >= 0)),
  check (kind not in ('context','mentor_update') or target_run_id is not null),
  check (kind <> 'project_backup' or target_project_id is not null)
);

create table studio.package_manifest_item (
  workspace_id uuid not null,
  package_id uuid not null,
  path text not null,
  role text not null,
  record_count bigint,
  size_bytes bigint not null,
  digest studio.sha256 not null,
  artifact_id uuid,
  primary key (workspace_id, package_id, path),
  check (record_count >= 0),
  check (size_bytes >= 0),
  check (length(path) > 0)
);

create table studio.package_application (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  package_id uuid not null,
  intent_token uuid not null,
  target_run_id uuid,
  base_seq bigint,
  applied_seq bigint,
  status text not null,
  preview jsonb not null,
  conflict jsonb,
  created_at studio.instant not null default now(),
  primary key (workspace_id, id),
  unique (workspace_id, intent_token),
  check (status in ('preview', 'conflict', 'applied', 'failed', 'aborted')),
  check (jsonb_typeof(preview) = 'object'),
  check (base_seq is null or base_seq >= 0),
  check (applied_seq is null or target_run_id is not null)
);

commit;
