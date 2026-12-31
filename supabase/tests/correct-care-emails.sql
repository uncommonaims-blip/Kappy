-- The weekly emails follow corrections and removals. Uses the made-up team from weekly-billing-email.sql.
\set QUIET on
update public.kappy_members set active=true where team_id=s.id('team');
delete from kappy_private.billing_email_log;delete from public.kappy_billing_settings;
insert into public.kappy_billing_settings(team_id,guardian_email,caregiver_updates) values(s.id('team'),'gil@example.test',true);
select s.saved('2026-12-27 15:00Z') \g /dev/null
delete from public.kappy_activity_events where team_id=s.id('team');
insert into public.kappy_activity_events(team_id,author_id,activity_key,activity_label,occurred_at,created_at,details) select s.id('team'),s.id('ben'),'medication','Medication','2026-12-22 15:00Z',now(),d from unnest(array['right','wrong','twice']) d;
select s.is('one is corrected',s.act('ben',format('select public.kappy_correct_activity(%L,%L,null,%L)',(select id from public.kappy_activity_events where details='wrong'),'2026-12-22 16:00Z','fixed')),'ok 1');
select s.is('one is removed',s.act('ann',format('select public.kappy_remove_care_entry(%L,%L)','activity',(select id from public.kappy_activity_events where details='twice'))),'ok 1');
create table s.fixed as select e from jsonb_array_elements(kappy_private.claim_billing_emails('2026-12-29 14:00Z')) e where e ? 'events';
select s.is('both weekly documents have the corrected week',(select string_agg(distinct (e->>'kind')||' '||jsonb_path_query_array(e,'$.events[*].details')::text,'; ') from s.fixed),'caregivers ["right", "fixed"]; guardian ["right", "fixed"]');
