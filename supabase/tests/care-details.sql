-- Checks migrations/20261229030000_care_details_and_ranges.sql, using the made-up people from privacy-and-pay.sql.
\set QUIET on
insert into auth.users(id,email) values(gen_random_uuid(),'fay@example.test');
insert into t.ids(k,v) select 'fay',id from auth.users where email='fay@example.test';
insert into t.ids(k) values('care');
insert into public.kappy_teams(id,name,created_by) values(t.id('care'),'Care house',t.id('ann'));
insert into public.kappy_members(team_id,user_id,role) values(t.id('care'),t.id('ann'),'admin'),(t.id('care'),t.id('fay'),'family'),(t.id('care'),t.id('ben'),'caregiver');
create function t.tap(who text,author text,amount text,details text) returns text language sql as $$ select t.act(who,format($q$insert into public.kappy_activity_events(team_id,author_id,activity_key,activity_label,occurred_at,amount,details) values(t.id('care'),t.id(%L),'water','Had water',now(),%s,%L)$q$,author,amount,details)) $$;
select t.is('a caregiver saves an amount and a detail',t.tap('ben','ben','2','With lunch'),'ok 1');
select t.is('a plain tap still saves',t.tap('ben','ben','null',null),'ok 1');
select t.is('a negative amount is refused',t.tap('ben','ben','-1',null),'%check constraint%');
select t.is('someone outside the team cannot save',t.tap('zoe','zoe','1',null),'%row-level security%');
select t.is('nobody records under another name',t.tap('ben','ann','1',null),'%row-level security%');
select t.is('details can be added after a tap',t.act('ben',$$update public.kappy_activity_events set amount=1 where team_id=t.id('care') and amount is null$$),'ok 1');
select t.is('a teammate cannot change them',t.act('ann',$$update public.kappy_activity_events set amount=9 where team_id=t.id('care')$$),'ok 0');
select t.is('the time and item stay as recorded',t.act('ben',$$update public.kappy_activity_events set occurred_at=now()$$),'permission denied%');
update public.kappy_activity_events set created_at=now()-interval '2 hours' where team_id=t.id('care');
select t.is('after an hour the record is settled',t.act('ben',$$update public.kappy_activity_events set amount=9 where team_id=t.id('care')$$),'ok 0');

create function t.range(who text,low text,high text) returns text language sql as $$ select t.act(who,format($q$insert into public.kappy_care_ranges(team_id,activity_key,low,high,updated_by) values(t.id('care'),'water',%s,%s,auth.uid()) on conflict(team_id,activity_key) do update set team_id=excluded.team_id,activity_key=excluded.activity_key,low=excluded.low,high=excluded.high,updated_by=excluded.updated_by$q$,low,high)) $$;
select t.is('a caregiver cannot set a range',t.range('ben','1','2'),'%row-level security%');
select t.is('someone outside the team cannot set a range',t.range('zoe','1','2'),'%row-level security%');
select t.is('family sets a range',t.range('fay','1','2'),'ok 1');
select t.is('an administrator changes it',t.range('ann','2','3'),'ok 1');
select t.is('a range must be the right way round',t.range('ann','5','3'),'%check constraint%');
select t.is('a caregiver can see it',t.act('ben','select * from public.kappy_care_ranges'),'ok 1');
select t.is('other teams cannot',t.act('zoe','select * from public.kappy_care_ranges'),'ok 0');
select t.is('signed-out visitors cannot',t.act('nobody','select * from public.kappy_care_ranges'),'permission denied%');
select t.is('a caregiver cannot remove it',t.act('ben','delete from public.kappy_care_ranges'),'ok 0');
update public.kappy_teams set deleted_at=now() where id=t.id('care');
select t.is('a deleted team hides its ranges',t.act('ann','select * from public.kappy_care_ranges'),'ok 0');
update public.kappy_teams set deleted_at=null where id=t.id('care');
select t.is('family can remove a range',t.act('fay','delete from public.kappy_care_ranges'),'ok 1');
