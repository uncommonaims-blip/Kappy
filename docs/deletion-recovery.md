# Deletion and recovery

Status: implementation requirements; not deployed.

- Only an administrator of the affected team may initiate team deletion. Confirm team name and consequences; leaving is separate.
- Soft-delete teams atomically, deny ordinary access to archived teams and associated records, and preserve relationships for restoration.
- Participants may hide messages or conversations for themselves across devices. Sender alone may delete a message for everyone. Shared conversation deletion requires all participants' approval.
- Shared deletions have a 14-day recovery window. Record actor, timestamp, scope and expiry. Restore original IDs and permissions. Restrict backend recovery to authorized operators with audited access; team admin status alone does not authorize private message inspection.
- Scheduled purge after 14 days must respect legal holds and applicable care, payroll and financial retention requirements; disclose backup retention separately. No purge until dependency and retention checks are verified.
- Confirm every deletion, show scope and recovery window. Test cross-team denial, non-admin denial, participant isolation, concurrent deletion, restoration, expiry and backup behavior before enabling production deletion.
