#!/usr/bin/env bash
# Fresh local DB → migration → seed → rule tests. Needs local Postgres 16 (psql as $PGUSER).
set -euo pipefail
cd "$(dirname "$0")/.."
DB=${TEST_DB:-jl_test}
PSQL=${PSQL:-psql}
$PSQL -q -d postgres -c "drop database if exists $DB" -c "create database $DB"
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0001_init.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0004_topics_v3.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0005_backfill_moves.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0006_events_approval.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0007_join_expiry.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0008_apply_nudge.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0009_cv.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0010_backfill_cards.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0011_admin_watch.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0012_feedback.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0013_mdc_self_declared.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0014_post_roles_phone.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0015_clinic_details.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0016_listing_dates.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0017_locum_dates.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0018_housekeeping_backup.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0019_fill_survey_weekly.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0020_no_verification.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0021_strike_review.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0022_reports.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0023_restrict_promos_events.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0025_revoke_public_exec.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/migrations/0026_phone_nudge.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/seed/seed.sql
$PSQL -q -v ON_ERROR_STOP=1 -d $DB -f supabase/tests/rules.sql
