-- Run by run.sh after privacy-and-pay.sql, whose made-up people and helpers it reuses.
\set QUIET on
create function t.del(who text,name text) returns text language sql as $$ select t.act(who,format('select public.kappy_delete_team(t.id(''team''),%L)',name)) $$;
create function t.listed(who text) returns text language plpgsql as $$
declare r text;
begin
 perform set_config('request.jwt.claims',json_build_object('sub',t.id(who))::text,true);
 perform set_config('role','authenticated',true);
 select string_agg(name||' '||deleted_by_name||' '||can_restore,',') into r from public.kappy_deleted_teams();
 perform set_config('role','none',true);
 return coalesce(r,'none');
end $$;
-- What a person can see in one team: every table, by row count.
create temp table before_delete as select w who,t.sees(w) sees from unnest(array['ann','ben','cara']) w;
create temp table counts as select (select count(*) from public.kappy_messages) m,(select count(*) from public.kappy_calendar_entries) c,(select count(*) from public.kappy_members) p;
select t.act('ann',$$select public.kappy_team_link(t.id('team'))$$);

select t.is('caregiver cannot delete the team',t.del('ben','Test house'),'Admin required');
select t.is('another team''s admin cannot delete it',t.del('zoe','Test house'),'Admin required');
select t.is('a removed admin cannot delete it',t.del('dan','Test house'),'Admin required');
select t.is('signed-out visitors cannot delete it',t.act('nobody',$$select public.kappy_delete_team(t.id('team'),'Test house')$$),'permission denied%');
select t.is('the wrong name is refused',t.del('ann','Other house'),'That name does not match%');
select t.is('nobody can mark it deleted directly',t.act('ann','update public.kappy_teams set deleted_at=now()'),'permission denied%');
select t.is('nothing is listed yet',t.listed('ann'),'none');
select t.is('admin deletes it, ignoring capitals and spaces',t.del('ann',' test HOUSE '),'ok 1');
select t.is(who||' now sees nothing in it',(select coalesce(string_agg(x,' '),'nothing') from unnest(string_to_array(t.sees(who),' ')) x where x !~ '=0$'),'nothing') from before_delete;
select t.is('the team itself is hidden',t.act('ann','select * from public.kappy_teams'),'ok 0');
select t.is('nobody can post to it',t.act('ann',$$insert into public.kappy_messages(team_id,author_id,body) values(t.id('team'),t.id('ann'),'x')$$),'%row-level security%');
select t.is('nobody can change its schedule',t.act('ann',$$update public.kappy_calendar_entries set title='x'$$),'ok 0');
insert into public.kappy_calendar_entries(team_id,created_by,kind,status,starts_at,ends_at) values(t.id('team'),t.id('ben'),'request','pending',now()+interval '30 days',now()+interval '31 days');
select t.is('its schedule requests cannot be decided',t.act('ann',format('select public.kappy_decide_request(%L,false)',(select id from public.kappy_calendar_entries where team_id=t.id('team') and kind='request' and starts_at>now()+interval '29 days'))),'Only the Care Steward%');
delete from public.kappy_calendar_entries where team_id=t.id('team') and kind='request' and starts_at>now()+interval '29 days';
select t.is('its invitation link stops working',t.join('eve','Eve',t.token()),'%expired%');
select t.is('it cannot be deleted twice',t.del('ann','Test house'),'Admin required');
select t.is('nothing was erased',(select (m=(select count(*) from public.kappy_messages) and c=(select count(*) from public.kappy_calendar_entries) and p=(select count(*) from public.kappy_members))::text from counts),'true');
select t.is('the other team is unaffected',t.act('zoe','select * from public.kappy_teams'),'ok 1');
select t.is('the admin sees who deleted it and can restore it',t.listed('ann'),'Test house Ann true');
select t.is('a caregiver sees it but cannot restore it',t.listed('ben'),'Test house Ann false');
select t.is('removed and outside people see no trace',t.listed('dan')||t.listed('zoe'),'nonenone');
select t.is('caregiver cannot restore it',t.act('ben',$$select public.kappy_restore_team(t.id('team'))$$),'Admin required');
select t.is('another team''s admin cannot restore it',t.act('zoe',$$select public.kappy_restore_team(t.id('team'))$$),'Admin required');
select t.is('a removed admin cannot restore it',t.act('dan',$$select public.kappy_restore_team(t.id('team'))$$),'Admin required');
select t.is('admin restores it',t.act('ann',$$select public.kappy_restore_team(t.id('team'))$$),'ok 1');
select t.is(who||' sees exactly what they saw before',t.sees(who),sees) from before_delete;
select t.is('both steps are recorded',(select string_agg(action||' '||(actor=t.id('ann')),',' order by id) from kappy_private.team_deletion_log),'deleted true,restored true');
select t.is('the app cannot read that record',t.act('ann','select * from kappy_private.team_deletion_log'),'permission denied%');
select t.is('it can be deleted again',t.del('ann','Test house'),'ok 1');
update public.kappy_teams set deleted_at=now()-interval '15 days' where id=t.id('team');
select t.is('after 14 days it is no longer listed',t.listed('ann'),'none');
select t.is('and cannot be restored in the app',t.act('ann',$$select public.kappy_restore_team(t.id('team'))$$),'%no longer be restored%');
select t.is('and stays closed',t.act('ann','select * from public.kappy_messages'),'ok 0');
