-- Checks migrations/20261231140000_caregiver_limits.sql. Runs after call-outs.sql and uses its helpers. Every person here is made up.
\set QUIET on
insert into s.ids(k) values('w1'),('w2'),('w3'),('new');
delete from public.kappy_calendar_entries where team_id=s.id('team');delete from public.kappy_notifications where team_id=s.id('team');delete from vault.decrypted_secrets;
update public.kappy_members set backup=false where team_id=s.id('team');
-- Hours after midnight Eastern on a Monday at least a week away.
create function s.mon(h numeric) returns timestamptz language sql as $$ select (date_trunc('week',now() at time zone 'America/New_York')+interval '14 days'+h*interval '1 hour') at time zone 'America/New_York' $$;
create function s.shift(k text,who text,h numeric,len numeric) returns void language sql as $$
 insert into public.kappy_calendar_entries(id,team_id,created_by,assigned_to,kind,status,starts_at,ends_at) values(s.id(k),s.id('team'),s.id('ann'),s.id(who),'shift','approved',s.mon(h),s.mon(h+len))
 on conflict(id) do update set assigned_to=excluded.assigned_to,starts_at=excluded.starts_at,ends_at=excluded.ends_at $$;
create function s.limits(who text,person text,h text,d text,r text) returns text language sql as $$ select s.act(who,format('select public.kappy_set_limits(%L,%L,%s,%s,%s)',s.id('team'),s.id(person),h,d,r)) $$;
create function s.over(k text,who text) returns text language sql as $$ select coalesce(kappy_private.over_limit(s.id(k),s.id(who)),'fine') $$;

select s.shift('w1','cara',8,12),s.shift('w2','cara',32,12),s.shift('new',null,80,12) \g /dev/null
select s.is('no limits, nothing to pass',s.over('new','cara'),'fine');
select s.is('others cannot set them',s.limits('ben','cara','40','null','null')||s.limits('zoe','cara','40','null','null'),'Only the caregiver%Only the caregiver%');
select s.is('family has none',s.limits('ann','fay','40','null','null'),'That person is not a caregiver%');
select s.is('nonsense is refused',s.limits('cara','cara','0','null','null')||s.limits('cara','cara','null','9','null'),'%check constraint%check constraint%');
select s.is('Cara sets 36 hours, which is exactly enough',s.limits('cara','cara','36','null','null')||' '||s.over('new','cara'),'ok 1 fine');
select s.is('the Care Steward sets 35, one too few',s.limits('ann','cara','35','null','null')||' '||s.over('new','cara'),'ok 1 hours');
select s.is('two days are used, so a third passes a limit of two',s.limits('ann','cara','null','2','null')||' '||s.over('new','cara'),'ok 1 days');
select s.is('three is fine',s.limits('ann','cara','null','3','null')||' '||s.over('new','cara'),'ok 1 fine');
select s.shift('new',null,24*5,48) \g /dev/null
select s.is('a two-day shift is two days',s.over('new','cara'),'days');
select s.shift('new',null,24*3+20,12) \g /dev/null
select s.is('an overnight shift is one',s.over('new','cara'),'fine');
select s.shift('new',null,20,12) \g /dev/null
select s.is('a second shift on the same day is not another day',s.limits('ann','cara','null','2','null')||' '||s.over('new','cara'),'ok 1 fine');
select s.is('but there is no rest around it',s.limits('ann','cara','null','null','8')||' '||s.over('new','cara'),'ok 1 rest');
select s.shift('new',null,52,12) \g /dev/null
select s.is('exactly enough rest is fine',s.over('new','cara'),'fine');
select s.is('one hour more is not',s.limits('ann','cara','null','null','9')||' '||s.over('new','cara'),'ok 1 rest');
select s.shift('w3','cara',24*7+30,12),s.shift('new',null,24*7-6,12) \g /dev/null
select s.is('a shift from Sunday night counts in each week for its own part',s.limits('ann','cara','30','null','null')||' '||s.over('new','cara')||' '||s.limits('ann','cara','29','null','null')||' '||s.over('new','cara'),'ok 1 fine ok 1 hours');
select s.is('its one day belongs to Sunday',s.limits('ann','cara','null','1','null')||' '||s.over('w3','cara'),'ok 1 fine');
select s.shift('new',null,80,12) \g /dev/null

select s.is('limits are private',s.act('cara','select * from public.kappy_work_limits')||s.act('ann','select * from public.kappy_work_limits')||s.act('ben','select * from public.kappy_work_limits')||s.act('zoe','select * from public.kappy_work_limits'),'ok 1ok 1ok 0ok 0');
select s.is('and only change through Kappy',s.act('cara','update public.kappy_work_limits set max_hours=99'),'permission denied%');
select s.is('the Care Steward gets the list, nobody else does',s.act('ann',format('select * from public.kappy_over_limits(%L,%L)',s.id('team'),array[s.id('new'),s.id('w3')]))||s.act('cara',format('select * from public.kappy_over_limits(%L,%L)',s.id('team'),array[s.id('new')])),'ok 1Only the Care Steward%');
select s.is('asking skips Cara, even as a backup',s.backup('ann','cara',true)||' '||s.find('ann','new')||' '||s.offers('new'),'ok 1 ok 1 ben=waiting dan=waiting');
select s.is('asking by hand skips Cara too',s.offer('ann','new','cara')||' '||s.offers('new'),'%ben=waiting dan=waiting');
select s.is('the Care Steward can still choose Cara',s.assign('ann','new','cara')||' '||s.worker('new'),'ok 1 cara');
select s.is('signed-out visitors can do none of it',(select string_agg(has_function_privilege('anon',p.oid,'execute')::text,',') from pg_proc p where proname in('kappy_set_limits','kappy_over_limits','over_limit')),'false,false,false');
