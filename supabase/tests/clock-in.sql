-- Checks migrations/20261231200000_clock_in.sql in team "care": ann is Care Steward, fay family, ben and cara caregivers, zoe is outside.
\set QUIET on
create function t.clock(who text,ago text default null) returns text language sql as $$ select t.act(who,format('select public.kappy_clock_in(%L,%L)',t.id('care'),now()-ago::interval)) $$;
create function t.out(who text) returns text language sql as $$ select t.act(who,format('select public.kappy_clock_out(%L)',t.id('care'))) $$;
-- Everyone's times, oldest first, in minutes ago: "ben 60-0, cara 0-".
create function t.times() returns text language sql as $$ select coalesce(string_agg(i.k||' '||round(extract(epoch from now()-c.started_at)/60)||'-'||coalesce(round(extract(epoch from now()-c.ended_at)/60)::text,''),', ' order by c.started_at,c.ended_at),'none')
 from public.kappy_clock_entries c join t.ids i on i.v=c.user_id where c.team_id=t.id('care') $$;
create function t.last(who text) returns uuid language sql as $$ select id from public.kappy_clock_entries where user_id=t.id(who) order by started_at desc limit 1 $$;
create function t.fix(who text,entry uuid,a text,b text) returns text language sql as $$ select t.act(who,format('select public.kappy_correct_clock(%L,%L,%L)',entry,now()-a::interval,now()-b::interval)) $$;
create function t.told(who text) returns text language sql as $$ select coalesce((select title from public.kappy_notifications where recipient_id=t.id(who) and team_id=t.id('care') and body like '%clock times%' order by created_at desc limit 1),'nothing') $$;
create function t.asked(who text,at timestamptz default null) returns text language plpgsql as $$ declare r text; begin
 perform set_config('request.jwt.claims',json_build_object('sub',t.id(who))::text,true);r:=public.kappy_on_shift(t.id('care'),at)::text;return r; end $$;
create function t.record(who text,ago text default '0') returns text language plpgsql as $$ declare r text; begin
 r:=t.act(who,format('insert into public.kappy_activity_events(team_id,author_id,activity_key,activity_label,occurred_at) values(%L,%L,%L,%L,%L)',t.id('care'),t.id(who),'nap','Had a nap',now()-ago::interval));
 return r||' '||(select off_shift::text from public.kappy_activity_events where activity_key='nap' order by ctid desc limit 1); end $$;
create function t.checkin(who text) returns text language plpgsql as $$ declare r text; begin
 r:=t.act(who,format('insert into public.kappy_wellbeing(team_id,author_id,observed_on,mood) values(%L,%L,current_date,%L)',t.id('care'),t.id(who),'good'));
 return r||' '||(select off_shift::text from public.kappy_wellbeing where author_id=t.id(who) and team_id=t.id('care') order by ctid desc limit 1); end $$;

-- Marks
select t.is('entries from before stay unmarked',(select count(off_shift)::text from public.kappy_activity_events),'0');
select t.is('with nobody clocked in, a tap is saved and marked',t.asked('ben')||t.record('ben'),'falseok 1 true');
select t.is('and so is a check-in',t.checkin('ben'),'ok 1 true');

-- Clocking in and out
select t.is('a caregiver clocks in',t.clock('ben','60 minutes')||' '||t.times(),'ok 1 ben 60-');
select t.is('twice changes nothing',t.clock('ben')||' '||t.times(),'ok 1 ben 60-');
select t.is('their entries are not marked',t.asked('ben')||t.record('ben')||t.checkin('ben'),'trueok 1 falseok 1 false');
select t.is('other people''s are',t.record('cara')||t.record('ann')||t.record('fay'),'ok 1 trueok 1 trueok 1 true');
select t.is('the team sees who is on the clock',t.act('fay','select 1 from public.kappy_clock_entries'),'ok 1');
select t.is('outsiders and visitors do not',t.act('zoe','select 1 from public.kappy_clock_entries')||t.act('nobody','select 1 from public.kappy_clock_entries'),'ok 0permission denied%');
select t.is('family and outsiders cannot clock in',t.clock('fay')||t.clock('zoe'),'Only caregivers%Only caregivers%');
select t.is('nor can signed-out visitors',t.clock('nobody'),'permission denied%');
select t.is('nobody writes times around the rules',t.act('ben',$$update public.kappy_clock_entries set started_at=now()$$)||t.act('ben',format('insert into public.kappy_clock_entries(team_id,user_id,started_at) values(%L,%L,now())',t.id('care'),t.id('ben'))),'permission denied%permission denied%');
select t.is('not in the future',t.clock('cara','-10 minutes'),'The time cannot%');
select t.is('nor before the other person started',t.clock('cara','2 hours'),'That is before%');
select t.is('the next person ends the shift, also at an earlier time',t.clock('cara','10 minutes')||' '||t.times(),'ok 1 ben 60-10, cara 10-');
select t.is('and the previous one is told',t.told('ben'),'Your shift ended when%');
select t.is('only one person is on the clock',(select count(*)::text from public.kappy_clock_entries where ended_at is null),'1');
select t.is('teammates do not see past times',t.act('fay','select 1 from public.kappy_clock_entries')||t.act('cara','select 1 from public.kappy_clock_entries')||t.act('ann','select 1 from public.kappy_clock_entries')||t.act('ben','select 1 from public.kappy_clock_entries'),'ok 1ok 1ok 2ok 2');
select t.is('care from their own shift is not marked later',t.record('ben','30 minutes')||t.record('ben'),'ok 1 falseok 1 true');

-- Undo
select t.is('someone else cannot undo it',t.act('ben',format('select public.kappy_undo_clock_in(%L)',t.last('cara'))),'This can no longer%');
select t.is('undo puts the previous person back',t.act('cara',format('select public.kappy_undo_clock_in(%L)',t.last('cara')))||' '||t.times()||' '||t.told('ben'),'ok 1 ben 60- You are still%');
select t.clock('cara');update public.kappy_clock_entries set created_at=now()-interval '20 minutes' where user_id=t.id('cara');
select t.is('undo closes after 15 minutes',t.act('cara',format('select public.kappy_undo_clock_in(%L)',t.last('cara'))),'This can no longer%');

-- Corrections
select t.is('times cannot overlap',t.fix('cara',t.last('cara'),'30 minutes',null)||'|'||t.times(),'These times overlap with Ben%|ben 60-0, cara 0-');
select t.is('you correct your own',t.fix('ben',t.last('ben'),'70 minutes','30 minutes')||' '||t.times(),'ok 1 ben 70-30, cara 0-');
select t.is('then the other fits, and stays on the clock',t.fix('cara',t.last('cara'),'30 minutes',null)||' '||t.times(),'ok 1 ben 70-30, cara 30-');
select t.is('not someone else''s',t.fix('cara',t.last('ben'),'70 minutes','40 minutes'),'You cannot change%');
select t.is('the end comes after the start',t.fix('ben',t.last('ben'),'30 minutes','70 minutes'),'The finish time%');
select t.is('a finished shift cannot be reopened',t.fix('ben',t.last('ben'),'70 minutes',null),'Enter when%');
select t.is('the Care Steward corrects anyone''s, and they are told',t.fix('ann',t.last('ben'),'75 minutes','35 minutes')||' '||t.told('ben'),'ok 1 The Care Steward corrected%');
select t.is('the times from before are kept',(select count(*)||' '||bool_and(before ? 'started_at') from kappy_private.clock_history where action='corrected'),'3 true');
select t.is('clock times leave pay alone',(select count(*)::text from public.kappy_shift_amendments where team_id=t.id('care')),'0');
select t.is('clocking out',t.out('cara')||' '||t.out('cara')||' '||t.times(),'ok 1 You are already clocked out ben 75-35, cara 30-0');
select t.is('and back in later',t.clock('cara')||' '||t.times(),'ok 1 ben 75-35, cara 30-0, cara 0-');
select t.is('you remove a mistaken one, not another person''s',t.act('ben',format('select public.kappy_remove_clock(%L)',t.last('cara')))||t.act('cara',format('select public.kappy_remove_clock(%L)',t.last('cara')))||' '||t.times(),'You cannot remove%ok 1 ben 75-35, cara 30-0');
update public.kappy_clock_entries set created_at=now()-interval '8 days';
select t.is('after 7 days only the Care Steward can',t.fix('ben',t.last('ben'),'80 minutes','35 minutes')||t.fix('ann',t.last('ben'),'80 minutes','35 minutes'),'You cannot change%ok 1');
update public.kappy_members set active=false where team_id=t.id('care') and user_id=t.id('ben');
select t.is('someone who left cannot clock in',t.clock('ben'),'Only caregivers%');
update public.kappy_members set active=true where team_id=t.id('care') and user_id=t.id('ben');

-- Marks, continued
select t.is('nobody sets the mark themselves',t.act('ann',format('insert into public.kappy_wellbeing(team_id,author_id,observed_on,off_shift) values(%L,%L,current_date,false)',t.id('care'),t.id('ann'))),'permission denied%');
select t.is('or changes it',t.act('ben','update public.kappy_activity_events set off_shift=false'),'permission denied%');
select t.is('outsiders get no answer',t.asked('zoe'),'false');
insert into t.ids(k) values('marked'),('unmarked');
insert into public.kappy_activity_events(id,team_id,author_id,activity_key,activity_label,created_at,off_shift) values
 (t.id('marked'),t.id('care'),t.id('ben'),'nap','Had a nap',now()-interval '1 hour',false),(t.id('unmarked'),t.id('care'),t.id('ben'),'nap','Had a nap',now()-interval '1 hour',null);
create function t.again(k text) returns text language plpgsql as $$ begin perform t.gone('ben','activity',k);
 perform t.act('ben',format('select public.kappy_restore_care_entry(%s)',(select max(id) from kappy_private.care_entry_history where action='removed')));
 return (select coalesce(off_shift::text,'none') from public.kappy_activity_events where id=t.id(k)); end $$;
select t.is('restoring keeps the mark',t.again('marked')||' '||t.again('unmarked'),'false none');
