-- Checks migrations/20261231080000_correct_care_entries.sql, using team "care" from care-details.sql: ann is Care Steward, fay family, ben a caregiver.
\set QUIET on
insert into public.kappy_members(team_id,user_id,role) values(t.id('care'),t.id('cara'),'caregiver');
delete from public.kappy_activity_events where team_id=t.id('care');
insert into t.ids(k) values('tap'),('old'),('anns'),('mood') on conflict do nothing;
insert into public.kappy_activity_events(id,team_id,author_id,activity_key,activity_label,occurred_at,created_at,amount,details) values
 (t.id('tap'),t.id('care'),t.id('ben'),'water','Had water','2026-12-22 15:00Z',now()-interval '2 days',2,'With lunch'),
 (t.id('old'),t.id('care'),t.id('ben'),'water','Had water','2026-12-22 16:00Z',now()-interval '8 days',1,null),
 (t.id('anns'),t.id('care'),t.id('ann'),'meal','Ate a meal','2026-12-22 17:00Z',now(),null,null);
insert into public.kappy_wellbeing(id,team_id,author_id,observed_on,mood,steps,notes) values(t.id('mood'),t.id('care'),t.id('ben'),'2026-12-22','good',100,'kept');
create table t.copy as select to_jsonb(e) j from public.kappy_activity_events e where id=t.id('tap');
create function t.fix(who text,k text,amount text,at text default '2026-12-22 15:00Z') returns text language sql as $$ select t.act(who,format('select public.kappy_correct_activity(%L,%L,%s,%L)',t.id(k),at,amount,'With lunch')) $$;
create function t.gone(who text,kind text,k text) returns text language sql as $$ select t.act(who,format('select public.kappy_remove_care_entry(%L,%L)',kind,t.id(k))) $$;
create function t.changes(who text) returns text language plpgsql as $$ declare r text; begin
 perform set_config('request.jwt.claims',json_build_object('sub',t.id(who))::text,true);
 select coalesce(string_agg(action||case when restore_until is null then '' else '*' end,' ' order by change_id),'none') into r from public.kappy_care_changes(t.id('care')); return r; end $$;
create function t.back(who text) returns text language sql as $$ select t.act(who,format('select public.kappy_restore_care_entry(%s)',(select max(id) from kappy_private.care_entry_history where action='removed'))) $$;

select t.is('saving without a change leaves no mark',t.fix('ben','tap','2')||' '||t.changes('ann'),'ok 1 none');
select t.is('a teammate cannot correct it',t.fix('cara','tap','1'),'You cannot change%');
select t.is('nor can family',t.fix('fay','tap','1'),'You cannot change%');
select t.is('nor another team''s Care Steward',t.fix('zoe','tap','1'),'You cannot change%');
select t.is('signed-out visitors cannot call it',t.fix('nobody','tap','1'),'permission denied%');
select t.is('its author can',t.fix('ben','tap','1','2026-12-22 14:00Z'),'ok 1');
select t.is('the new time and amount are saved and marked',(select amount||' '||(occurred_at at time zone 'UTC')||' '||(corrected_by=t.id('ben')) from public.kappy_activity_events where id=t.id('tap')),'1 2026-12-22 14:00:00 true');
select t.is('the old amount is kept',(select before->>'amount' from kappy_private.care_entry_history),'2');
select t.is('a future time is refused',t.fix('ben','tap','1','2100-01-01'),'The time cannot%');
select t.is('a negative amount is refused',t.fix('ben','tap','-1'),'%check constraint%');
select t.is('after 7 days the author cannot',t.fix('ben','old','2')||t.gone('ben','activity','old'),'You cannot change%You cannot remove%');
select t.is('the Care Steward still can',t.fix('ann','old','2'),'ok 1');
select t.is('nobody corrects around the history',t.act('ann',$$update public.kappy_activity_events set amount=9 where activity_key='water'$$)||t.act('ben',$$delete from public.kappy_activity_events$$),'ok 0permission denied%');
select t.is('nor marks an entry themselves',t.act('ben',$$update public.kappy_activity_events set corrected_at=null$$),'permission denied%');
select t.is('nor reads the raw history',t.act('ann','select * from kappy_private.care_entry_history'),'permission denied%');

select t.is('a caregiver cannot remove the Care Steward''s entry',t.gone('ben','activity','anns'),'You cannot remove%');
select t.is('an unknown kind is refused',t.gone('ann','message','tap'),'You cannot remove%');
update t.copy set j=(select to_jsonb(e) from public.kappy_activity_events e where id=t.id('tap'));
select t.is('its author removes it',t.gone('ben','activity','tap'),'ok 1');
select t.is('it is out of everyone''s sight',t.act('ann',format('select * from public.kappy_activity_events where id=%L',t.id('tap'))),'ok 0');
select t.is('removing twice does nothing more',t.gone('ben','activity','tap'),'You cannot remove%');
select t.is('the Care Steward sees every change',t.changes('ann'),'corrected corrected removed*');
select t.is('the author sees changes to their own',t.changes('ben'),'corrected corrected removed*');
select t.is('others see none',t.changes('cara')||t.changes('fay')||t.changes('zoe'),'nonenonenone');
select t.is('a teammate cannot put it back',t.back('cara'),'You cannot put%');
select t.is('its author can',t.back('ben'),'ok 1');
select t.is('exactly as it was',(select (to_jsonb(e)=j)::text from public.kappy_activity_events e,t.copy where e.id=t.id('tap')),'true');
select t.is('only once',t.back('ben'),'This entry can no longer%');
select t.is('the list no longer offers it',t.changes('ann'),'corrected corrected');
select t.is('what the Care Steward removed',t.gone('ann','activity','tap'),'ok 1');
select t.is('only the Care Steward puts back',t.back('ben')||' '||t.changes('ben'),'You cannot put% removed');
update kappy_private.care_entry_history set at=now()-interval '14 days' where action='removed';
select t.is('after 14 days it stays out',t.back('ann'),'This entry can no longer%');
select t.is('but its copy is not erased',(select count(*)::text from kappy_private.care_entry_history where action='removed'),'2');

create function t.checkin(who text,mood text) returns text language sql as $$ select t.act(who,format('select public.kappy_correct_checkin(%L,%L,%L,null)',t.id('mood'),'2026-12-21',mood)) $$;
select t.is('a check-in: not by a teammate',t.checkin('cara','low'),'You cannot change%');
select t.is('by its author',t.checkin('ben','low'),'ok 1');
select t.is('a made-up mood is refused',t.checkin('ben','not great'),'%check constraint%');
select t.is('other parts of it are kept',(select observed_on||' '||mood||' '||coalesce(steps::text,'-')||' '||notes from public.kappy_wellbeing where id=t.id('mood')),'2026-12-21 low - kept');
select t.is('it can be removed and put back',t.gone('ben','checkin','mood')||t.back('ben')||(select mood from public.kappy_wellbeing where id=t.id('mood')),'ok 1ok 1low');
update public.kappy_members set active=false where team_id=t.id('care') and user_id=t.id('ben');
select t.is('someone who left can change nothing',t.checkin('ben','good')||t.changes('ben'),'You cannot change%none');
update public.kappy_members set active=true where team_id=t.id('care') and user_id=t.id('ben');
update public.kappy_teams set deleted_at=now() where id=t.id('care');
select t.is('nor can anyone in a deleted team',t.checkin('ann','good')||t.changes('ann'),'You cannot change%none');
update public.kappy_teams set deleted_at=null where id=t.id('care');
