#!/usr/bin/env bash
# Rebuilds the live rules in an empty local Postgres, applies the draft fixes, and checks them with made-up people.
# Usage: DATABASE_URL=postgres://... supabase/tests/run.sh   (the database must be empty; never the live one)
set -euo pipefail
cd "$(dirname "$0")/.."
run(){ psql "$DATABASE_URL" -qX -v ON_ERROR_STOP=1 "$@"; }
run -f tests/live-baseline.sql
# The order the live project applied them in, which is not file-name order.
for f in work_records private_receipt_uploads payment_acknowledgments notifications; do run -f migrations/20261120_$f.sql; done
run -f tap-track-beta.sql -c 'alter publication supabase_realtime add table public.kappy_messages'
for f in 20261122190000_private_conversations 20261122191000_create_conversations 20261122200000_chat_preferences 20261122210000_team_join 20261122220000_calendar_billing; do run -f migrations/$f.sql; done
run -f ai-pilot-quota.sql -f migrations/20261206004000_reuse_direct_conversations.sql
[ "${BASELINE_ONLY:-}" ] && exit
run -f migrations/20261228160000_privacy_and_pay_controls.sql
run -f tests/privacy-and-pay.sql
run -f migrations/20261228170000_shift_approval.sql
run -f tests/shift-approval.sql
run -f migrations/20261228190000_team_deletion.sql
run -f tests/team-deletion.sql
run -f migrations/20261229010000_checks_without_timesheets.sql
run -f tests/checks.sql
run -f migrations/20261229030000_care_details_and_ranges.sql
run -f tests/care-details.sql
run -f tests/email-stubs.sql -f migrations/20261228210000_email_alerts.sql
run -f tests/email-alerts.sql
run -f migrations/20261229020000_weekly_billing_email.sql
run -f tests/weekly-billing-email.sql
run -f migrations/20261228200000_shift_offers.sql
run -f tests/shift-offers.sql
run -f migrations/20261231090000_call_outs_and_backups.sql
run -f tests/call-outs.sql
run -f migrations/20261231080000_correct_care_entries.sql
run -f tests/correct-care-entries.sql
run -f tests/correct-care-emails.sql
run -f migrations/20261231140000_caregiver_limits.sql
run -f tests/caregiver-limits.sql
run -f migrations/20261231180000_meal_photos.sql
run -f tests/meal-photos.sql
run -f migrations/20261231200000_off_shift_entries.sql
run -f tests/off-shift.sql
run -f migrations/20270101090000_food_month_reports.sql
run -f tests/food-months.sql
