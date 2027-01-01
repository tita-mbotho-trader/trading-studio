#!/usr/bin/env bash
# Called only by GitHub Actions with the checked-in local-only config.
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${STUDIO_DISPOSABLE_RECOVERY:-} == 1 ]]
cd "$(dirname "$0")/../db"
temp=$(mktemp -d)
mv supabase/migrations/{20261231000900_review_commit,20270101001000_import_contract,20270101001100_connected_workspace,20270101001200_application_commands}.sql "$temp/"
restore() { mv "$temp"/*.sql supabase/migrations/; rmdir "$temp"; }
trap restore EXIT
if ! supabase start -x studio,imgproxy,edge-runtime,logflare,vector,realtime,supavisor > "$RUNNER_TEMP/studio-supabase-start.log" 2>&1; then
  python3 ../tests/ci-diagnostics.py "$RUNNER_TEMP/studio-supabase-start.log"
  exit 1
fi
restore
trap - EXIT
if ! supabase migration up --local > "$RUNNER_TEMP/studio-supabase-upgrade.log" 2>&1; then
  python3 ../tests/ci-diagnostics.py "$RUNNER_TEMP/studio-supabase-upgrade.log"
  exit 1
fi
echo 'All twelve migrations applied to disposable local Supabase stack'
