-- Checks migrations/20261228170000_shift_approval.sql in a throwaway local database. Every person here is made up.
\set QUIET on
create schema s;
create table s.ids(k text primary key,v uuid not null default gen_random_uuid());
insert into s.ids(k) values('ann'),('ben'),('cara'),('dan'),('zoe'),('team'),('other'),('day'),('night'),('dans'),('later'),('off'),('swap'),('no');
create function s.id(k text) returns uuid language sql stable security definer as $$ select v from s.ids where ids.k=$1 $$;
create function s.act(who text,stmt text) returns text language plpgsql as $$
declare n bigint; r text;
begin
 perform set_config('request.jwt.claims',json_build_object('sub',s.id(who))::text,true);perform set_config('role','authenticated',true);
 begin execute stmt; get diagnostics n=row_count; r:='ok '||n; exception when others then r:=sqlerrm; end;
 perform set_config('role','none',true);return r;
end $$;
create function s.is(label text,got text,want text) returns void language plpgsql as $$
begin if got is distinct from want and not coalesce(got like want,false) then raise exception 'FAILED: % (got "%", wanted "%")',label,got,want; end if; raise notice 'ok: %',label; end $$;
grant usage on schema s to authenticated;
insert into auth.users(id,email,raw_user_meta_data) select v,k||'@example.test',jsonb_build_object('kappy_display_name',initcap(k)) from s.ids where k in('ann','ben','cara','dan','zoe');
insert into public.kappy_teams(id,name,created_by) values(s.id('team'),'Test house',s.id('ann')),(s.id('other'),'Other house',s.id('zoe'));
insert into public.kappy_members(team_id,user_id,role) select s.id('team'),s.id(k),case k when 'ann' then 'admin' else 'caregiver' end from unnest(array['ann','ben','cara','dan']) k;
insert into public.kappy_members(team_id,user_id,role) values(s.id('other'),s.id('zoe'),'admin');
create function s.at(h int) returns timestamptz language sql stable as $$ select date_trunc('day',now())+interval '3 days'+h*interval '1 hour' $$;
insert into public.kappy_calendar_entries(id,team_id,created_by,assigned_to,kind,status,starts_at,ends_at,title) values
 (s.id('day'),s.id('team'),s.id('ann'),s.id('ben'),'shift','approved',s.at(8),s.at(20),''),
 (s.id('night'),s.id('team'),s.id('ann'),s.id('ben'),'shift','approved',s.at(20),s.at(32),''),
 (s.id('dans'),s.id('team'),s.id('ann'),s.id('dan'),'shift','approved',s.at(8),s.at(20),''),
 (s.id('later'),s.id('team'),s.id('ann'),s.id('ben'),'shift','approved',s.at(80),s.at(90),'');
insert into public.kappy_calendar_entries(id,team_id,created_by,kind,status,starts_at,ends_at,title) values
 (s.id('off'),s.id('team'),s.id('ben'),'request','pending',s.at(0),s.at(24)-interval '1 second','Day off'),
 (s.id('no'),s.id('team'),s.id('dan'),'request','pending',s.at(0),s.at(24)-interval '1 second','Dan off');
-- changes: pairs of shift and person; a null person leaves the shift open
create function s.decide(who text,req text,ok boolean,variadic pairs text[] default '{}') returns text language sql as $$
 select s.act(who,format('select public.kappy_decide_request(%L,%L,%L,%L,%L)',s.id(req),ok,s.at(0),s.at(24),
  (select coalesce(jsonb_agg(jsonb_build_object('shift',s.id(pairs[i]),'to',s.id(pairs[i+1]))),'[]') from generate_subscripts(pairs,1) i where i%2=1))) $$;
create function s.now_working() returns text language sql as $$ select string_agg(i.k||'='||coalesce(p.k,'open'),' ' order by i.k) from public.kappy_calendar_entries c join s.ids i on i.v=c.id left join s.ids p on p.v=c.assigned_to where c.kind='shift' $$;
create function s.status(req text) returns text language sql as $$ select status from public.kappy_calendar_entries where id=s.id(req) $$;
grant execute on all functions in schema s to authenticated;

select s.is('a caregiver cannot approve',s.decide('ben','off',true,'day','cara','night',null),'Only the Care Steward%');
select s.is('another team''s Care Steward cannot',s.decide('zoe','off',true,'day','cara','night',null),'Only the Care Steward%');
select s.is('approval must cover every affected shift',s.decide('ann','off',true,'day','cara'),'The schedule changed%');
select s.is('nobody gets two shifts at once',s.decide('ann','off',true,'night','cara','day','dan'),'That person is already working%');
select s.is('an outsider cannot be assigned',s.decide('ann','off',true,'day','zoe','night',null),'That person is no longer%');
select s.is('someone else''s shift cannot be moved',s.decide('ann','off',true,'day','cara','night',null,'dans','cara'),'The schedule changed%');
select s.is('a shift on another day cannot be moved',s.decide('ann','off',true,'day','cara','night',null,'later','cara'),'The schedule changed%');
select s.is('after all those the schedule is untouched',s.now_working()||' '||s.status('off'),'dans=dan day=ben later=ben night=ben pending');
select s.is('approval moves the shift',s.decide('ann','off',true,'day','cara','night',null),'ok 1');
select s.is('Cara has the day, the night is open',s.now_working()||' '||s.status('off'),'dans=dan day=cara later=ben night=open approved');
select s.is('Cara and Ben are told, nobody else',(select string_agg(i.k||': '||title,', ' order by i.k) from public.kappy_notifications n join s.ids i on i.v=n.recipient_id where kind='schedule_decision'),'ben: Schedule request approved, cara: You have a new shift');
select s.is('it cannot be decided twice',s.decide('ann','off',false),'This request was already decided%');
select s.is('declining works',s.decide('ann','no',false),'ok 1');
select s.is('and leaves the schedule alone',s.now_working()||' '||s.status('no'),'dans=dan day=cara later=ben night=open declined');
insert into public.kappy_calendar_entries(id,team_id,created_by,kind,status,starts_at,ends_at) values(s.id('swap'),s.id('team'),s.id('cara'),'request','pending',s.at(1),s.at(2));
select s.is('a shift can stay with the person who asked',s.decide('ann','swap',true,'day','cara')||' '||s.now_working(),'ok 1 dans=dan day=cara later=ben night=open');
insert into s.ids(k) values('cares');
insert into public.kappy_calendar_entries(id,team_id,created_by,kind,status,starts_at,ends_at) values(s.id('cares'),s.id('team'),s.id('cara'),'request','pending',s.at(1),s.at(2));
select s.is('Dan is removed from the team',s.act('ann',$$select public.kappy_remove_member(s.id('team'),s.id('dan'))$$),'ok 1');
select s.is('a removed member is not offered',s.act('ann',$q$do $d$ begin if exists(select 1 from public.kappy_member_directory(s.id('team')) where display_name='Dan') then raise exception 'still listed'; end if; end $d$$q$),'ok 0');
select s.is('and cannot be given a shift',s.decide('ann','cares',true,'day','dan'),'That person is no longer on the team');
update public.kappy_members set active=false where user_id=s.id('ann');
select s.is('a removed Care Steward cannot decide',s.decide('ann','cares',true,'day','cara'),'Only the Care Steward%');
