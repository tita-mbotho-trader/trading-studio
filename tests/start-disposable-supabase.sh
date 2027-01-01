#!/usr/bin/env bash
# Called only by GitHub Actions with the checked-in local-only config.
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS:-} == true && ${STUDIO_DISPOSABLE_RECOVERY:-} == 1 ]]
cd "$(dirname "$0")/../db"
migration=supabase/migrations/20261231000900_review_commit.sql
temp=$(mktemp)
mv "$migration" "$temp"
trap 'mv "$temp" "$migration"' EXIT
if ! supabase start -x studio,imgproxy,edge-runtime,logflare,vector,realtime,supavisor > "$RUNNER_TEMP/studio-supabase-start.log" 2>&1; then
  python3 ../tests/ci-diagnostics.py "$RUNNER_TEMP/studio-supabase-start.log"
  exit 1
fi
mv "$temp" "$migration"
trap - EXIT
if ! supabase migration up --local > "$RUNNER_TEMP/studio-supabase-upgrade.log" 2>&1; then
  python3 ../tests/ci-diagnostics.py "$RUNNER_TEMP/studio-supabase-upgrade.log"
  exit 1
fi
echo 'All nine migrations applied to disposable local Supabase stack'
