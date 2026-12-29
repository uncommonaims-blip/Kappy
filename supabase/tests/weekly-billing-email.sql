-- Checks migrations/20261229020000_weekly_billing_email.sql, after email-alerts.sql has set up its made-up people.
\set QUIET on
update public.kappy_members set active=true where team_id=s.id('team');
update vault.decrypted_secrets set decrypted_secret='https://fn.example.test' where name='kappy_email_url';
delete from net.calls;delete from public.kappy_calendar_entries where team_id=s.id('team');
create function s.due(at timestamptz) returns text language sql as $$ select coalesce(string_agg(email||' '||to_char(period_start at time zone 'UTC','MM-DD HH24')||' '||to_char(period_end at time zone 'UTC','MM-DD HH24'),', ' order by email),'nobody') from kappy_private.due_billing_emails(at) $$;
create function s.want(who text) returns text language sql as $$ select s.act(who,format('insert into public.kappy_chat_preferences(team_id,user_id,weekly_billing_email) values(%L,%L,true) on conflict(team_id,user_id) do update set weekly_billing_email=true',s.id('team'),s.id(who))) $$;
-- Monday, December 28, 2026
select s.is('nobody is emailed until they ask',s.due('2026-12-28 12:00Z'),'nobody');
select s.is('an administrator turns it on',s.want('ann'),'ok 1');
select s.is('a caregiver who sets it gets nothing',s.want('cara'),'ok 1');
select s.is('nothing before 7 AM Monday',s.due('2026-12-28 11:59Z'),'nobody');
select s.is('at 7 AM Monday the finished week is due',s.due('2026-12-28 12:00Z'),'ann@example.test 12-21 05 12-28 05');
select s.is('7 AM follows summer time',s.due('2026-07-06 10:59Z')||'; '||s.due('2026-07-06 11:00Z'),'nobody; ann@example.test 06-29 04 07-06 04');
select s.is('a missed Monday is caught up',s.due('2027-01-01 15:00Z'),'ann@example.test 12-21 05 12-28 05');

insert into public.kappy_billing_rates(team_id,user_id,rate) values(s.id('team'),s.id('ben'),25) on conflict(team_id,user_id) do update set rate=25;
insert into public.kappy_calendar_entries(team_id,created_by,assigned_to,kind,status,starts_at,ends_at,title) values
 (s.id('team'),s.id('ann'),s.id('ben'),'shift','approved','2026-12-21 13:00Z','2026-12-22 01:00Z',''),
 (s.id('team'),s.id('ann'),s.id('ben'),'shift','approved','2026-12-28 13:00Z','2026-12-28 20:00Z',''),
 (s.id('other'),s.id('zoe'),null,'shift','approved','2026-12-22 13:00Z','2026-12-22 20:00Z','');
insert into public.kappy_expenses(team_id,worker_id,spent_on,category,amount,description) values
 (s.id('team'),s.id('ben'),'2026-12-20','groceries',1,'before'),(s.id('team'),s.id('ben'),'2026-12-27','groceries',2,'Sunday'),(s.id('team'),s.id('ben'),'2026-12-28','groceries',3,'after');
select kappy_private.ask_for_billing_emails('2026-12-28 11:00Z') \g /dev/null
select s.is('the hourly check stays quiet when nothing is due',(select count(*)::text from net.calls),'0');
select kappy_private.ask_for_billing_emails('2026-12-28 12:00Z') \g /dev/null
select s.is('it asks the sender without any private details',(select string_agg(body::text,',') from net.calls),'{"weekly": true}');

create table s.job as select kappy_private.claim_billing_emails('2026-12-28 12:00Z') j;
select s.is('one email, to the administrator',(select jsonb_array_length(j)||' '||(j->0->>'to') from s.job),'1 ann@example.test');
select s.is('only this team''s shifts in this week',(select jsonb_array_length(j->0->'shifts')::text from s.job),'1');
select s.is('expenses run Monday through Sunday',(select jsonb_path_query_array(j,'$[0].expenses[*].description')::text from s.job),'["Sunday"]');
select s.is('people are named',(select j->0->'names'->>s.id('ben')::text from s.job),'Ben');
select s.is('it is not sent twice',kappy_private.claim_billing_emails('2026-12-28 12:10Z')::text,'[]');
select s.is('a sender that died is tried again',s.due('2026-12-28 13:00Z'),'ann@%');
select public.kappy_finish_billing_email(s.id('team'),s.id('ann'),'2026-12-28 05:00Z',false) \g /dev/null
select s.is('a refused email is tried again',s.due('2026-12-28 13:00Z'),'ann@%');
update kappy_private.billing_email_log set attempts=6;
select s.is('but not forever',s.due('2026-12-28 13:00Z'),'nobody');
update kappy_private.billing_email_log set attempts=1;
select kappy_private.claim_billing_emails('2026-12-28 13:00Z') \g /dev/null
select public.kappy_finish_billing_email(s.id('team'),s.id('ann'),'2026-12-28 05:00Z',null) \g /dev/null
select s.is('one that may have arrived is not repeated',s.due('2026-12-28 15:00Z'),'nobody');
select s.is('the next week is due as usual',s.due('2027-01-04 12:00Z'),'ann@example.test 12-28 05 01-04 05');

create function s.weekly_refused(k text) returns text language plpgsql as $$ begin perform public.kappy_claim_billing_emails(k); return 'let in'; exception when others then return sqlerrm; end $$;
select s.is('a wrong key is refused',s.weekly_refused('wrong'),'Unauthorized');
select s.is('so is a missing one',s.weekly_refused(null),'Unauthorized');
select s.is('the right key is accepted',s.weekly_refused('shared'),'let in');
select s.is('an administrator cannot call the sender''s functions',s.act('ann',$$select public.kappy_claim_billing_emails('shared')$$),'permission denied%');
select s.is('or read its log',s.act('ann','select * from kappy_private.billing_email_log'),'permission denied%');
update public.kappy_teams set deleted_at=now() where id=s.id('team');
select s.is('a deleted team gets none',s.due('2027-01-04 12:00Z'),'nobody');
update public.kappy_teams set deleted_at=null where id=s.id('team');
update public.kappy_members set active=false where team_id=s.id('team') and user_id=s.id('ann');
select s.is('nor does an administrator who left',s.due('2027-01-04 12:00Z'),'nobody');
