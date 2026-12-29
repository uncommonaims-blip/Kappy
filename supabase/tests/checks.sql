-- Checks migrations/20261229010000_checks_without_timesheets.sql, using the made-up people from privacy-and-pay.sql.
\set QUIET on
insert into public.kappy_members(team_id,user_id,role) values(t.id('other'),t.id('eve'),'caregiver');
create function t.check_for(who text,worker text,number text,recorder text) returns text language sql as $$ select t.act(who,format($q$insert into public.kappy_payments(team_id,worker_id,week_start,amount,check_number,written_on,delivery_note,recorded_by) values(t.id('other'),t.id(%L),current_date,100,%L,current_date,'Kitchen',t.id(%L))$q$,worker,number,recorder)) $$;
select t.is('nobody in this team has sent a timesheet',(select count(*)::text from public.kappy_weekly_submissions where team_id=t.id('other')),'0');
select t.is('admin records a check without one',t.check_for('zoe','eve','201','zoe'),'ok 1');
select t.is('a check needs someone on the team',t.check_for('zoe','ben','202','zoe'),'%row-level security%');
select t.is('a caregiver cannot record a check',t.check_for('eve','eve','203','eve'),'%row-level security%');
select t.is('an admin cannot record it under another name',t.check_for('zoe','eve','204','eve'),'%row-level security%');
select t.is('another team''s admin cannot record it',t.check_for('ann','eve','205','ann'),'%row-level security%');
select t.is('the caregiver confirms it',t.act('eve',$$update public.kappy_payments set received_at=now()$$),'ok 1');
