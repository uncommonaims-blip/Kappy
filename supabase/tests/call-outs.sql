-- Checks migrations/20261231080000_call_outs_and_backups.sql. Runs after shift-offers.sql and uses its helpers. Every person here is made up.
\set QUIET on
insert into s.ids(k) values('soon'),('far'),('lone'),('old');
update public.kappy_members set active=true where team_id=s.id('team');
delete from public.kappy_calendar_entries where team_id=s.id('team');delete from public.kappy_notifications where team_id=s.id('team');
delete from vault.decrypted_secrets;
insert into public.kappy_calendar_entries(id,team_id,created_by,assigned_to,kind,status,starts_at,ends_at) values
 (s.id('soon'),s.id('team'),s.id('ann'),s.id('ben'),'shift','approved',now()+interval '10 hours',now()+interval '20 hours'),
 (s.id('far'),s.id('team'),s.id('ann'),s.id('ben'),'shift','approved',s.at(8),s.at(20)),
 (s.id('lone'),s.id('team'),s.id('ann'),s.id('ben'),'shift','approved',s.at(56),s.at(68)),
 (s.id('old'),s.id('team'),s.id('ann'),s.id('ben'),'shift','approved',now()-interval '1 hour',now()+interval '1 hour');
create function s.out(who text,shift text,note text default '') returns text language sql as $$ select s.act(who,format('select public.kappy_call_out(%L,%L)',s.id(shift),note)) $$;
create function s.undo(who text,shift text) returns text language sql as $$ select s.act(who,format('select public.kappy_undo_call_out(%L)',s.id(shift))) $$;
create function s.find(who text,shift text) returns text language sql as $$ select s.act(who,format('select public.kappy_find_cover(%L)',s.id(shift))) $$;
create function s.backup(who text,person text,yes boolean) returns text language sql as $$ select s.act(who,format('select public.kappy_set_backup(%L,%L,%L)',s.id('team'),s.id(person),yes)) $$;
create function s.search(shift text) returns text language sql as $$ select coalesce((select stage||' '||extract(epoch from next_at-now())::int/60 from public.kappy_cover_searches where shift_id=s.id(shift)),'none') $$;
create function s.worker(shift text) returns text language sql as $$ select coalesce((select k from public.kappy_calendar_entries c join s.ids on v=c.assigned_to where c.id=s.id(shift)),'open') $$;
create function s.wait_for(t interval) returns void language sql as $$ select kappy_private.advance_all_covers(now()+t) $$;

select s.is('a caregiver cannot mark backups',s.backup('ben','cara',true),'Only the Care Steward%');
select s.is('another team''s Care Steward cannot',s.backup('zoe','cara',true),'Only the Care Steward%');
select s.is('family cannot be a backup',s.backup('ann','fay',true),'That person is not a caregiver%');
select s.is('the Care Steward marks Cara',s.backup('ann','cara',true),'ok 1');

select s.is('nobody can call out of someone else''s shift',s.out('dan','soon')||s.out('ann','soon')||s.out('zoe','soon'),'This is not your shiftThis is not your shiftThis is not your shift');
select s.is('a started shift needs a phone call',s.out('ben','old'),'This shift has already started%');
select s.is('Ben can''t make it',s.out('ben','soon','Fever'),'ok 1');
select s.is('the shift is open and only the backup is asked',s.worker('soon')||' '||s.offers('soon')||' '||s.search('soon'),'open cara=waiting backups 30');
select s.is('the Care Steward and the backup are told, without the reason',s.told(),'ann: Ben can''t make a shift, cara: Can you take a shift?');
select s.is('calling out twice is refused',s.out('ben','soon'),'This is not your shift');
select s.is('the reason is for Ben and the Care Steward only',s.act('ben','select * from public.kappy_call_outs')||s.act('ann','select * from public.kappy_call_outs')||s.act('cara','select * from public.kappy_call_outs')||s.act('zoe','select * from public.kappy_call_outs'),'ok 1ok 1ok 0ok 0');
select s.is('only the Care Steward sees the search',s.act('ann','select * from public.kappy_cover_searches')||s.act('cara','select * from public.kappy_cover_searches'),'ok 1ok 0');
select s.is('nobody can write either directly',s.act('ben','update public.kappy_call_outs set undone_at=now()')||s.act('ann','delete from public.kappy_cover_searches'),'permission denied%permission denied%');
select s.wait_for('20 minutes') \g /dev/null
select s.is('nothing happens before the half hour is up',s.offers('soon'),'cara=waiting');
select s.wait_for('31 minutes') \g /dev/null
select s.is('then everyone else is asked, but not Ben, family or the Care Steward',s.offers('soon')||' '||s.told(),'cara=waiting dan=waiting dan: Can you take a shift?');
select s.wait_for('40 minutes') \g /dev/null
select s.is('they get their own half hour',s.told(),'nobody');
select s.wait_for('62 minutes') \g /dev/null
select s.is('then the Care Steward is told nobody can',s.told()||' '||s.search('soon'),'ann: Nobody can take a shift yet alerted%');
select s.wait_for('3 hours') \g /dev/null
select s.is('once',s.told(),'nobody');
select s.is('a late yes still counts',s.answer('dan','soon',true)||' '||s.told(),'ok 1 ann: Dan can take a shift');
select s.is('and does not assign the shift',s.worker('soon'),'open');
select s.is('the Care Steward gives it to Dan and the search ends',s.assign('ann','soon','dan')||' '||s.worker('soon')||' '||s.search('soon'),'ok 1 dan none');
select s.is('Ben cannot take it back then',s.undo('ben','soon'),'This shift is no longer open');
select s.is('the call-out stays on record',(select note from public.kappy_call_outs where shift_id=s.id('soon') and undone_at is null),'Fever');
select s.told() \g /dev/null

select s.is('Ben can''t make a later shift',s.out('ben','far')||' '||s.search('far'),'ok 1 backups 240');
select s.is('when the backup says no, everyone else is asked at once',s.answer('cara','far',false)||' '||s.offers('far')||' '||s.told(),'ok 1 cara=no dan=waiting ann: Ben can''t make a shift, cara: Can you take a shift?, dan: Can you take a shift?');
select s.is('when they all say no, the Care Steward hears at once',s.answer('dan','far',false)||' '||s.told(),'ok 1 ann: Nobody can take a shift yet');
select s.is('someone else cannot undo it',s.undo('dan','far'),'This shift is no longer open');
select s.is('Cara changes to yes',s.answer('cara','far',true),'ok 1');
select s.told() \g /dev/null
select s.is('Ben can make it after all',s.undo('ben','far')||' '||s.worker('far')||' '||s.offers('far')||' '||s.search('far'),'ok 1 ben none none');
select s.is('everyone who needs to know is told',s.told(),'ann: Ben can make a shift after all, cara: A shift you said yes to is no longer open');
select s.is('Ben can call out again',s.out('ben','far')||' '||s.offers('far'),'ok 1 cara=waiting');
select s.is('a yes stops the clock',s.answer('cara','far',true),'ok 1');
select s.told() \g /dev/null
select s.wait_for('9 hours') \g /dev/null
select s.is('so nobody else is bothered',s.offers('far')||' '||s.told(),'cara=yes nobody');

insert into public.kappy_calendar_entries(team_id,created_by,kind,starts_at,ends_at) values(s.id('team'),s.id('cara'),'unavailable',s.at(48),s.at(72)),(s.id('team'),s.id('dan'),'unavailable',s.at(48),s.at(72));
select s.is('with nobody free, the Care Steward hears right away',s.out('ben','lone')||' '||s.offers('lone')||' '||s.told(),'ok 1 none ann: Ben can''t make a shift, ann: Nobody can take a shift yet');
delete from public.kappy_calendar_entries where kind='unavailable' and team_id=s.id('team');
select s.is('a covered shift needs no search',s.find('ann','soon'),'This shift is no longer open');
select s.is('the team can see who is a backup',s.act('ben','select 1 from public.kappy_members where backup'),'ok 1');
select s.is('a caregiver cannot start a search',s.find('ben','lone'),'Only the Care Steward%');
select s.is('the Care Steward can try again later, backups first',s.find('ann','lone')||' '||s.offers('lone')||' '||s.search('lone'),'ok 1 cara=waiting backups 240');
select s.told() \g /dev/null
update public.kappy_teams set deleted_at=now() where id=s.id('team');select s.wait_for('5 hours') \g /dev/null
select s.is('a deleted team is left alone',s.offers('lone')||' '||s.told(),'cara=waiting nobody');
update public.kappy_teams set deleted_at=null where id=s.id('team');
select s.wait_for('60 days') \g /dev/null
select s.is('searches end once the shift starts',s.search('lone')||s.search('far')||' '||s.told(),'nonenone nobody');
select s.is('signed-out visitors can do none of it',(select string_agg(has_function_privilege('anon',p.oid,'execute')::text,',') from pg_proc p where proname in('kappy_call_out','kappy_undo_call_out','kappy_find_cover','kappy_set_backup')),'false,false,false,false');

insert into vault.decrypted_secrets values('kappy_email_key','shared');delete from kappy_private.email_log;
create function s.email(title text) returns text language sql as $$ with n as (insert into public.kappy_notifications(team_id,recipient_id,kind,title) values(s.id('team'),s.id('ann'),'schedule_request',title) returning id) select id::text from n $$;
select s.email('Ben can''t make a shift') as one,s.email('Nobody can take a shift yet') as two \gset
select s.is('the call-out email names nobody',public.kappy_claim_email(:'one','shared')->>'subject','Someone can''t make a shift');
select s.is('an unfilled shift gets its own email, even minutes later',public.kappy_claim_email(:'two','shared')->>'subject','A shift still needs someone');
