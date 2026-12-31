-- Checks migrations/20261231200000_off_shift_entries.sql in team "care": ann is Care Steward, fay family, ben and cara caregivers, zoe is outside.
\set QUIET on
delete from public.kappy_calendar_entries where team_id=t.id('care');
create function t.shift(who text,a text,b text,s text default 'approved') returns void language sql as $$
 insert into public.kappy_calendar_entries(team_id,created_by,assigned_to,kind,status,starts_at,ends_at) values(t.id('care'),t.id('ann'),t.id(who),'shift',s,now()+a::interval,now()+b::interval) $$;
create function t.asked(who text,at timestamptz default null) returns text language plpgsql as $$ declare r text; begin
 perform set_config('request.jwt.claims',json_build_object('sub',t.id(who))::text,true);r:=public.kappy_on_shift(t.id('care'),at)::text;return r; end $$;
create function t.record(who text,ago text default '0') returns text language plpgsql as $$ declare r text; begin
 r:=t.act(who,format('insert into public.kappy_activity_events(team_id,author_id,activity_key,activity_label,occurred_at) values(%L,%L,%L,%L,%L)',t.id('care'),t.id(who),'nap','Had a nap',now()-ago::interval));
 return r||' '||(select off_shift::text from public.kappy_activity_events where activity_key='nap' order by ctid desc limit 1); end $$;
create function t.checkin(who text) returns text language plpgsql as $$ declare r text; begin
 r:=t.act(who,format('insert into public.kappy_wellbeing(team_id,author_id,observed_on,mood) values(%L,%L,current_date,%L)',t.id('care'),t.id(who),'good'));
 return r||' '||(select off_shift::text from public.kappy_wellbeing where author_id=t.id(who) and team_id=t.id('care') order by ctid desc limit 1); end $$;

select t.is('entries from before stay unmarked',(select count(off_shift)::text from public.kappy_activity_events),'0');
select t.is('with no shift, a tap is saved and marked',t.asked('ben')||t.record('ben'),'falseok 1 true');
select t.is('and so is a check-in',t.checkin('ben'),'ok 1 true');
select t.shift('ben','-2 hours','2 hours'),t.shift('cara','-2 hours','2 hours');
select t.is('two people on shift can both record',t.asked('ben')||t.record('ben')||t.asked('cara')||t.record('cara'),'trueok 1 falsetrueok 1 false');
select t.is('check-ins too',t.checkin('ben'),'ok 1 false');
select t.is('the Care Steward and family follow the same rule',t.record('ann')||t.record('fay'),'ok 1 trueok 1 true');
select t.is('nobody sets the mark themselves',t.act('ann',format('insert into public.kappy_wellbeing(team_id,author_id,observed_on,off_shift) values(%L,%L,current_date,false)',t.id('care'),t.id('ann'))),'permission denied%');
select t.is('or changes it',t.act('ben','update public.kappy_activity_events set off_shift=false'),'permission denied%');
select t.is('outsiders get no answer',t.asked('zoe'),'false');
select t.is('nor do signed-out visitors',t.act('nobody',format('select public.kappy_on_shift(%L)',t.id('care'))),'permission denied%');
delete from public.kappy_calendar_entries where team_id=t.id('care');
select t.shift('ben','-4 hours','-10 minutes'),t.shift('cara','-4 hours','-1 hour');
select t.is('handover: 10 minutes over still counts',t.record('ben'),'ok 1 false');
select t.is('an hour over does not',t.record('cara'),'ok 1 true');
select t.is('unless it happened during the shift',t.asked('cara',now()-interval '2 hours')||t.record('cara','2 hours'),'trueok 1 false');
delete from public.kappy_calendar_entries where team_id=t.id('care');
select t.shift('ben','10 minutes','4 hours'),t.shift('cara','-1 hour','1 hour','pending');
select t.is('arriving 10 minutes early counts',t.record('ben'),'ok 1 false');
select t.is('an unapproved shift does not',t.record('cara'),'ok 1 true');
delete from public.kappy_calendar_entries where team_id=t.id('care');

-- Removing and restoring keeps the mark, also for an entry from before marks.
insert into t.ids(k) values('marked'),('unmarked');
insert into public.kappy_activity_events(id,team_id,author_id,activity_key,activity_label,created_at,off_shift) values
 (t.id('marked'),t.id('care'),t.id('ben'),'nap','Had a nap',now()-interval '1 hour',false),(t.id('unmarked'),t.id('care'),t.id('ben'),'nap','Had a nap',now()-interval '1 hour',null);
create function t.again(k text) returns text language plpgsql as $$ begin perform t.gone('ben','activity',k);
 perform t.act('ben',format('select public.kappy_restore_care_entry(%s)',(select max(id) from kappy_private.care_entry_history where action='removed')));
 return (select coalesce(off_shift::text,'none') from public.kappy_activity_events where id=t.id(k)); end $$;
select t.is('restoring keeps the mark',t.again('marked')||' '||t.again('unmarked'),'false none');
