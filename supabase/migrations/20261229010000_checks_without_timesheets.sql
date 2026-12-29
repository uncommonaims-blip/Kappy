-- Lets an administrator record a check for anyone on the team. The old rule also asked for a submitted
-- weekly timesheet, which the app no longer uses, so no check could be recorded.
alter policy manager_records_written_checks on public.kappy_payments with check(
 recorded_by=(select auth.uid()) and kappy_private.is_payroll_manager(team_id)
 and exists(select 1 from public.kappy_members m where m.team_id=kappy_payments.team_id and m.user_id=kappy_payments.worker_id));
