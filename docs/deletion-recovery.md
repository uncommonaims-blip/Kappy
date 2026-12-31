# Deletion and recovery

Status: approved by project owner on December 5, 2026. Team deletion and the 14-day restore are built (`20261228190000_team_deletion.sql`); so are correcting, removing and restoring Tap & Track records and check-ins (`20261231080000_correct_care_entries.sql`): people for their own entries for 7 days, the Care Steward for any entry, with every change kept in a private history. Meal photos (`20261231180000_meal_photos.sql`) follow their meal: removing it hides them, restoring it brings them back, and a replaced photo stays in the history. A month after they were taken, and once that month's food report is saved, photos are deleted for good if the Care Steward turned that on (`20270101090000_food_month_reports.sql`, `kappy-photo-cleanup`). Message and conversation deletion and permanent purge are not built.

- Only an administrator of the affected team may initiate team deletion. Confirm team name and consequences; leaving is separate.
- Soft-delete teams atomically, deny ordinary access to archived teams and associated records, and preserve relationships for restoration.
- Participants may hide messages or conversations for themselves across devices. Sender alone may delete a message for everyone. Shared conversation deletion requires all participants' approval.
- Shared deletions have a 14-day recovery window. Record actor, timestamp, scope and expiry. Restore original IDs and permissions. Restrict backend recovery to authorized operators with audited access; team admin status alone does not authorize private message inspection.
- Scheduled purge after 14 days must respect legal holds and applicable care, payroll and financial retention requirements; disclose backup retention separately. No purge until dependency and retention checks are verified.
- Confirm every deletion, show scope and recovery window. Test cross-team denial, non-admin denial, participant isolation, concurrent deletion, restoration, expiry and backup behavior before enabling production deletion.

## User disclosure and compliance

Before confirmation, disclose the 14-day recovery archive, authorized access restrictions, and possible longer legally required retention. Distinguish personal hiding from shared deletion. Publish the retention policy under Settings > Privacy & Data, including backup retention and recovery access. Determine applicable state and federal obligations by jurisdiction, operator status and record category before enabling permanent purge; do not assume HIPAA applicability or that 14 days satisfies care, employment, payroll or financial retention rules. Preserve legal holds and restrict access throughout retention. Obtain qualified legal review before claiming compliance.

## Release target

v0.9.20-beta. Advance the application version only after implementation and verification of the deletion, authorization, recovery and retention requirements above.
