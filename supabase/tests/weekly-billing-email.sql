-- Checks migrations/20261229020000_weekly_billing_email.sql, after email-alerts.sql has set up its made-up people.
\set QUIET on
update public.kappy_members set active=true where team_id=s.id('team');
update vault.decrypted_secrets set decrypted_secret='https://fn.example.test' where name='kappy_email_url';
delete from net.calls;delete from public.kappy_calendar_entries where team_id=s.id('team');
create function s.due(at timestamptz) returns text language sql as $$ select coalesce(string_agg(case kind when 'summary' then '' else kind||' ' end||email||' '||to_char(period_start at time zone 'UTC','MM-DD HH24')||' '||to_char(period_end at time zone 'UTC','MM-DD HH24'),', ' order by kind,email),'nobody') from kappy_private.due_billing_emails(at) $$;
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
select public.kappy_finish_billing_email(s.id('team'),'summary','ann@example.test','2026-12-28 05:00Z',false) \g /dev/null
select s.is('a refused email is tried again',s.due('2026-12-28 13:00Z'),'ann@%');
update kappy_private.billing_email_log set attempts=6;
select s.is('but not forever',s.due('2026-12-28 13:00Z'),'nobody');
update kappy_private.billing_email_log set attempts=1;
select kappy_private.claim_billing_emails('2026-12-28 13:00Z') \g /dev/null
select public.kappy_finish_billing_email(s.id('team'),'summary','ann@example.test','2026-12-28 05:00Z',null) \g /dev/null
select s.is('one that may have arrived is not repeated',s.due('2026-12-28 15:00Z'),'nobody');
select s.is('the next week is due as usual',s.due('2027-01-04 12:00Z'),'ann@example.test 12-28 05 01-04 05');

-- The financial manager, who has no account. Settings are saved on the Sunday before; the wait ends Tuesday at 9 AM.
create function s.finance(who text,address text,days int default 1) returns text language sql as $$ select s.act(who,format('insert into public.kappy_billing_settings(team_id,finance_email,wait_days) values(%L,%L,%s) on conflict(team_id) do update set team_id=excluded.team_id,finance_email=excluded.finance_email,wait_days=excluded.wait_days',s.id('team'),address,days)) $$;
create function s.saved(at timestamptz) returns void language plpgsql as $$ begin alter table public.kappy_billing_settings disable trigger stamp_billing_settings; update public.kappy_billing_settings set changed_at=at; alter table public.kappy_billing_settings enable trigger stamp_billing_settings; end $$;
update public.kappy_chat_preferences set weekly_billing_email=false;delete from kappy_private.billing_email_log;
select s.is('a caregiver cannot choose where billing goes',s.finance('cara','cara@example.test'),'%row-level security%');
select s.is('nor can another team''s administrator',s.finance('zoe','zoe@example.test'),'%row-level security%');
select s.is('two addresses in one are refused',s.finance('ann','a@example.test, b@example.test'),'%check constraint%');
select s.is('an administrator chooses the financial manager',s.finance('ann','Fay@Example.test'),'ok 1');
select s.is('a caregiver cannot read the address',s.act('cara','select * from public.kappy_billing_settings'),'ok 0');
select s.is('an administrator cannot backdate the settings',s.act('ann','update public.kappy_billing_settings set changed_at=''2020-01-01'''),'permission denied%');
select s.saved('2026-12-27 15:00Z') \g /dev/null
update public.kappy_chat_preferences set weekly_billing_email=true;
select s.is('the Monday email knows the deadline',(select (deadline at time zone 'UTC')::text from kappy_private.due_billing_emails('2026-12-28 13:00Z')),'2026-12-29 14:00:00');
update public.kappy_chat_preferences set weekly_billing_email=false;
select s.is('nothing extra on Monday',s.due('2026-12-28 13:00Z'),'nobody');
select s.is('Care Stewards are reminded at 8 AM Tuesday',s.due('2026-12-29 12:59Z')||'; '||s.due('2026-12-29 13:00Z'),'nobody; reminder ann@example.test%');
select s.is('nothing goes out a minute early',s.due('2026-12-29 13:59Z'),'reminder ann@%');
select s.is('then the week goes to the financial manager',s.due('2026-12-29 14:00Z'),'unreviewed fay@example.test 12-21 05 12-28 05');
select s.saved('2026-12-29 14:01Z') \g /dev/null
select s.is('saving after the wait is over sends nothing by surprise',s.due('2026-12-30 13:00Z'),'nobody');
select s.saved('2026-12-27 15:00Z') \g /dev/null
select s.is('a team with nothing to bill sends nothing',s.due('2027-01-27 13:00Z'),'nobody');
select kappy_private.claim_billing_emails('2026-12-29 14:00Z') as sent \gset
select public.kappy_finish_billing_email(s.id('team'),'unreviewed','fay@example.test','2026-12-28 05:00Z',true) \g /dev/null
select s.is('it goes once',s.due('2026-12-30 13:00Z'),'nobody');
select s.is('sending never approves the week',(select count(*)::text from public.kappy_billing_statements where team_id=s.id('team')),'0');
insert into public.kappy_billing_statements(team_id,period_end,snapshot,approved_by,approved_at) values(s.id('team'),'2026-12-28 05:00Z','{}',s.id('ann'),'2026-12-31 15:00Z');
select s.is('a late approval sends the approved version',s.due('2026-12-31 16:00Z'),'approved fay@example.test 12-21 05 12-28 05');
select s.is('which says it replaces the first',kappy_private.claim_billing_emails('2026-12-31 16:00Z')->0->>'replaces','true');
delete from kappy_private.billing_email_log;
select s.is('an approved week is never sent as unreviewed',s.due('2026-12-31 16:00Z'),'approved fay@example.test%');
select s.saved('2026-12-31 15:30Z') \g /dev/null
select s.is('a new financial manager is not sent weeks approved earlier',s.due('2026-12-31 16:00Z'),'nobody');
delete from public.kappy_billing_statements where team_id=s.id('team');
select s.is('clearing the address',s.act('ann','update public.kappy_billing_settings set finance_email=null'),'ok 1');
select s.saved('2026-12-27 15:00Z') \g /dev/null
select s.is('stops all of it',s.due('2026-12-29 13:00Z')||s.due('2026-12-29 14:00Z'),'nobodynobody');

-- The care team's week and the guardian's update.
delete from kappy_private.billing_email_log;delete from public.kappy_activity_events where team_id=s.id('team');delete from public.kappy_chat_preferences where team_id=s.id('team');
insert into public.kappy_members(team_id,user_id,role) values(s.id('team'),s.id('zoe'),'family');
insert into public.kappy_activity_events(team_id,author_id,activity_key,activity_label,occurred_at,details) values
 (s.id('team'),s.id('ben'),'medication','Medication','2026-12-21 05:00Z','first'),(s.id('team'),s.id('ben'),'medication','Medication','2026-12-28 04:59Z','last'),(s.id('team'),s.id('ben'),'medication','Medication','2026-12-28 05:00Z','next week'),(s.id('other'),s.id('zoe'),'meal','Ate a meal','2026-12-22 05:00Z','other team');
insert into public.kappy_calendar_entries(team_id,created_by,assigned_to,kind,status,starts_at,ends_at,title) values(s.id('team'),s.id('ann'),null,'shift','approved','2026-12-31 13:00Z','2027-01-01 01:00Z',''),(s.id('team'),s.id('ann'),null,'shift','approved','2027-01-05 13:00Z','2027-01-06 01:00Z','');
select s.is('caregivers get nothing until a Care Steward turns it on',s.due('2026-12-29 14:00Z'),'nobody');
select s.is('a caregiver cannot turn it on',s.act('cara','update public.kappy_billing_settings set caregiver_updates=true'),'ok 0');
select s.is('a Care Steward can',s.act('ann','update public.kappy_billing_settings set caregiver_updates=true,guardian_email=''Gil@example.test'''),'ok 1');
select s.is('saving it after Tuesday''s time sends nothing by surprise',(select count(*)::text from kappy_private.due_billing_emails(now()) where kind in('caregivers','guardian') and period_end<now()-interval '7 days'),'0');
select s.saved('2026-12-27 15:00Z') \g /dev/null
select s.is('nothing before 9 AM Tuesday',s.due('2026-12-29 13:59Z'),'nobody');
create function s.who(at timestamptz) returns text language sql as $$ select coalesce(string_agg(kind||' '||email,', ' order by kind,email),'nobody') from kappy_private.due_billing_emails(at) $$;
select s.is('then the care team and the guardian, but not family members',s.who('2026-12-29 14:00Z'),'caregivers ann@example.test, caregivers ben@example.test, caregivers cara@example.test, caregivers dan@example.test, guardian gil@example.test');
select s.is('a caregiver can opt out',s.act('cara',format('insert into public.kappy_chat_preferences(team_id,user_id,weekly_update_email) values(%L,%L,false)',s.id('team'),s.id('cara'))),'ok 1');
update public.kappy_members set active=false where team_id=s.id('team') and user_id=s.id('dan');
select s.is('and one who left gets none',s.who('2026-12-29 14:00Z'),'caregivers ann@example.test, caregivers ben@example.test, guardian gil@example.test');
update public.kappy_members set active=true where team_id=s.id('team');
create table s.care as select e from jsonb_array_elements(kappy_private.claim_billing_emails('2026-12-29 14:00Z')) e;
select s.is('only this team''s records from Monday through Sunday',(select jsonb_path_query_array(e,'$.events[*].details')::text from s.care where e->>'kind'='guardian'),'["first", "last"]');
select s.is('and only this week''s coming shifts',(select jsonb_array_length(e->'coming')::text from s.care where e->>'kind'='guardian'),'1');
select s.is('each goes once',s.who('2026-12-29 14:10Z'),'nobody');
delete from kappy_private.billing_email_log;update public.kappy_billing_settings set finance_email='fay@example.test' where team_id=s.id('team');select s.saved('2026-12-27 15:00Z') \g /dev/null
select s.is('the billing email never carries care records',(select string_agg((e ? 'events')::text,',') from jsonb_array_elements(kappy_private.claim_billing_emails('2026-12-29 14:00Z')) e where e->>'kind'='unreviewed'),'false');
delete from public.kappy_billing_settings;delete from kappy_private.billing_email_log;delete from public.kappy_members where team_id=s.id('team') and user_id=s.id('zoe');
insert into public.kappy_chat_preferences(team_id,user_id) select s.id('team'),s.id('ann') on conflict do nothing;
update public.kappy_chat_preferences set weekly_billing_email=true;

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
