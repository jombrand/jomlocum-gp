#!/usr/bin/env bash
# Full local test run: SQL rule tests + Deno unit tests + e2e (real Postgres, fake Telegram).
set -euo pipefail
cd "$(dirname "$0")/.."
PGU=${PGUSER:-postgres}
run_psql() { if [ -n "${PGHOST:-}" ] || [ "$(id -un)" = "$PGU" ]; then psql "$@"; else su "$PGU" -c "psql $(printf '%q ' "$@")"; fi; }
DB=jl_e2e
run_psql -q -d postgres -c "drop database if exists $DB" -c "create database $DB" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0001_init.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0004_topics_v3.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0005_backfill_moves.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0006_events_approval.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0007_join_expiry.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0008_apply_nudge.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0009_cv.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0010_backfill_cards.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0011_admin_watch.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0012_feedback.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0013_mdc_self_declared.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0014_post_roles_phone.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0015_clinic_details.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0016_listing_dates.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0017_locum_dates.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0018_housekeeping_backup.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0019_fill_survey_weekly.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0020_no_verification.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0021_strike_review.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0022_reports.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0023_restrict_promos_events.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0025_revoke_public_exec.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/migrations/0026_phone_nudge.sql" >/dev/null
run_psql -q -v ON_ERROR_STOP=1 -d $DB -f "$PWD/supabase/seed/seed.sql" >/dev/null
run_psql -q -d postgres -c "alter user $PGU password '${PGPASSWORD:-postgres}'" >/dev/null
TEST_DB=jl_test PSQL=run_psql bash -c "$(declare -f run_psql); PGU=$PGU; $(sed -n '/^DB=/,$p' scripts/test_sql.sh)"
cd supabase/functions
TEST_DB_URL="postgres://$PGU:${PGPASSWORD:-postgres}@localhost:5432/$DB" deno test -A tests/
