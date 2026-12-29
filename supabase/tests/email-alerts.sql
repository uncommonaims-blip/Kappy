-- Checks migrations/20261228210000_email_alerts.sql, after shift-approval.sql has set up its made-up people.
\set QUIET on
delete from public.kappy_notifications where team_id=s.id('team');
insert into public.kappy_members(team_id,user_id,role) select s.id('team'),s.id(k),case k when 'ann' then 'admin' else 'caregiver' end from unnest(array['ann','ben','cara','dan']) k on conflict do nothing;
update public.kappy_members set active=true where team_id=s.id('team');
create function s.notice(who text,kind text,title text default 'Ben needs a day off for chemo') returns uuid language sql as $$
 insert into public.kappy_notifications(team_id,recipient_id,kind,title,body) values(s.id('team'),s.id(who),kind,title,'private words') returning id $$;
create function s.claim(id uuid) returns jsonb language sql as $$ select public.kappy_claim_email(id,'shared') $$;
create function s.calls() returns bigint language sql as $$ select count(*) from net.calls $$;
create function s.later() returns void language sql as $$ update kappy_private.email_log set created_at=created_at-interval '1 hour' $$;

select s.notice('cara','schedule_decision') \g /dev/null
select s.is('email is off until it is set up',s.calls()::text,'0');
insert into vault.decrypted_secrets values('kappy_email_url','https://fn.example.test');
select s.notice('cara','schedule_decision') \g /dev/null
select s.is('one setting alone is not enough',s.calls()::text,'0');
insert into vault.decrypted_secrets values('kappy_email_key','shared');
select s.notice('cara','chat_message'),s.notice('ann','timesheet_submitted'),s.notice('ann','join_request') \g /dev/null
select s.is('only shift notices are emailed',s.calls()::text,'0');
select s.notice('cara','schedule_decision') as id \gset
select s.is('a shift notice asks for an email',s.calls()::text,'1');
select s.is('the request carries the notice id and nothing else',(select body::text from net.calls),jsonb_build_object('id',:'id')::text);

create function s.refused(id uuid,k text) returns text language plpgsql as $$ begin perform public.kappy_claim_email(id,k); return 'let in'; exception when others then return sqlerrm; end $$;
select s.is('a call with the wrong key is refused',s.refused(:'id','wrong'),'Unauthorized');
select s.is('so is a call with no key',s.refused(:'id',null),'Unauthorized');
select s.is('the email has fixed wording and no private details',s.claim(:'id')::text,
 '{"to": "cara@example.test", "line": "Open Kappy to see what changed.", "subject": "Your schedule has an update"}');
select s.is('the same notice is never emailed twice',s.claim(:'id')::text,null);
select s.is('a second notice within minutes adds no email',s.claim(s.notice('cara','schedule_decision'))::text,null);
select s.is('a different kind of notice still goes out',s.claim(s.notice('cara','schedule_request','Can you take a shift?'))->>'subject','Can you take a shift?');
select s.is('a Care Steward notice names nobody',s.claim(s.notice('ann','schedule_request','Cara can take a shift'))::text,
 '{"to": "ann@example.test", "line": "Something on the schedule is waiting for you. Open Kappy to see it.", "subject": "The schedule needs your attention"}');
select public.kappy_finish_email(:'id',true) \g /dev/null
select s.is('the result is recorded',(select state from kappy_private.email_log where notification_id=:'id'),'sent');
select s.later() \g /dev/null
select s.is('later notices are emailed again',s.claim(s.notice('cara','schedule_decision'))->>'to','cara@example.test');

select s.is('a caregiver can turn email off',s.act('dan',format('insert into public.kappy_chat_preferences(team_id,user_id,email_enabled) values(%L,%L,false)',s.id('team'),s.id('dan'))),'ok 1');
select s.is('and then gets none',s.claim(s.notice('dan','schedule_decision'))::text,null);
select s.is('nobody can change it for someone else',s.act('ben',format('update public.kappy_chat_preferences set email_enabled=true where user_id=%L',s.id('dan'))),'ok 0');
update public.kappy_members set active=false where team_id=s.id('team') and user_id=s.id('ben');
select s.is('a removed member gets none',s.claim(s.notice('ben','schedule_decision'))::text,null);
select s.later() \g /dev/null
select s.notice('cara','schedule_decision') as id \gset
select s.is('a caregiver cannot look up an email address',s.act('ben',format('select public.kappy_claim_email(%L,''shared'')',:'id')),'permission denied%');
select s.is('or mark an email as sent',s.act('ben',format('select public.kappy_finish_email(%L,true)',:'id')),'permission denied%');
select s.is('or read the email log',s.act('ann','select * from kappy_private.email_log'),'permission denied%');
update public.kappy_notifications set read_at=now() where id=:'id';
select s.is('a notice already read in Kappy is not emailed',s.claim(:'id')::text,null);

update vault.decrypted_secrets set decrypted_secret='broken' where name='kappy_email_url';
select s.notice('cara','schedule_decision') as id \gset
select s.is('an email problem never loses the notice',(select count(*)::text from public.kappy_notifications where id=:'id'),'1');
