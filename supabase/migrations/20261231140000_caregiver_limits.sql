-- DRAFT: not applied to the live project. Apply before publishing the matching app version. Needs 20261231090000.
-- Caregiver limits: most hours a week, most days a week, and hours of rest between shifts. Kappy never asks someone who
-- would pass one. The Care Steward sees it and can still decide otherwise.
begin;
-- An empty limit means no limit. Only the caregiver and the Care Steward see them.
create table public.kappy_work_limits(
 team_id uuid not null,
 user_id uuid not null,
 max_hours numeric(4,1) check(max_hours between 1 and 168),
 max_days smallint check(max_days between 1 and 7),
 min_rest smallint check(min_rest between 1 and 72),
 updated_at timestamptz not null default now(),
 primary key(team_id,user_id),
 foreign key(team_id,user_id) references public.kappy_members(team_id,user_id) on delete cascade);
alter table public.kappy_work_limits enable row level security;
revoke all on public.kappy_work_limits from anon,authenticated;
grant select on public.kappy_work_limits to authenticated;
create policy work_limits_read on public.kappy_work_limits for select to authenticated
 using(kappy_private.is_admin(team_id) or (user_id=(select auth.uid()) and kappy_private.is_member(team_id)));

create function public.kappy_set_limits(p_team uuid,p_user uuid,p_hours numeric,p_days integer,p_rest integer) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kappy_private.is_member(p_team) or not (p_user=auth.uid() or kappy_private.is_admin(p_team)) then raise exception 'Only the caregiver or the Care Steward can change these limits'; end if;
 if not exists(select 1 from public.kappy_members where team_id=p_team and user_id=p_user and active and role<>'family') then raise exception 'That person is not a caregiver on the team'; end if;
 insert into public.kappy_work_limits(team_id,user_id,max_hours,max_days,min_rest) values(p_team,p_user,p_hours,p_days,p_rest)
  on conflict(team_id,user_id) do update set max_hours=excluded.max_hours,max_days=excluded.max_days,min_rest=excluded.min_rest,updated_at=now();
end $$;

-- Which limit a person would pass by working this shift: rest, days, hours, or null. Weeks run Monday through Sunday,
-- Eastern, as billing does. A shift across two weeks counts in each for its own part. A shift counts as one day for
-- every 24 hours begun, so an overnight shift is one day and a two-day shift is two.
create function kappy_private.over_limit(p_shift uuid,p_user uuid) returns text
language plpgsql security definer set search_path='' as $$
declare s public.kappy_calendar_entries; l public.kappy_work_limits; v_week timestamp; v_from timestamptz; v_to timestamptz; v_hours numeric; v_days integer;
begin
 select * into s from public.kappy_calendar_entries where id=p_shift;
 select * into l from public.kappy_work_limits where team_id=s.team_id and user_id=p_user;
 if l.user_id is null then return null; end if;
 if l.min_rest is not null and exists(select 1 from public.kappy_calendar_entries e where e.team_id=s.team_id and e.kind='shift' and e.status='approved' and e.assigned_to=p_user and e.id<>s.id
  and e.starts_at<s.ends_at+make_interval(hours=>l.min_rest) and e.ends_at>s.starts_at-make_interval(hours=>l.min_rest)) then return 'rest'; end if;
 v_week:=date_trunc('week',s.starts_at at time zone 'America/New_York');
 while v_week at time zone 'America/New_York'<s.ends_at loop
  v_from:=v_week at time zone 'America/New_York';v_to:=(v_week+interval '7 days') at time zone 'America/New_York';
  with work as (select e.starts_at,e.ends_at,e.id=s.id as this from public.kappy_calendar_entries e where e.team_id=s.team_id and e.starts_at<v_to and e.ends_at>v_from
    and (e.id=s.id or (e.kind='shift' and e.status='approved' and e.assigned_to=p_user))),
   days as (select distinct (d at time zone 'America/New_York')::date as day,w.this from work w,generate_series(w.starts_at,w.ends_at-interval '1 second',interval '24 hours') d where d>=v_from and d<v_to)
  select (select sum(extract(epoch from least(ends_at,v_to)-greatest(starts_at,v_from)))/3600 from work),
   (select case when bool_or(this) then count(distinct day) else 0 end from days) into v_hours,v_days;
  if v_days>l.max_days then return 'days'; end if;
  if v_hours>l.max_hours then return 'hours'; end if;
  v_week:=v_week+interval '7 days';
 end loop;
 return null;
end $$;
-- For the Care Steward's list: everyone who would pass a limit, for each of these shifts.
create function public.kappy_over_limits(p_team uuid,p_shifts uuid[]) returns table(shift_id uuid,user_id uuid,reason text)
language plpgsql stable security definer set search_path='' as $$
begin
 if not kappy_private.is_admin(p_team) then raise exception 'Only the Care Steward can see this'; end if;
 return query select x.* from (select c.id,l.user_id,kappy_private.over_limit(c.id,l.user_id) as why from public.kappy_calendar_entries c join public.kappy_work_limits l on l.team_id=c.team_id
  where c.team_id=p_team and c.kind='shift' and c.id=any(p_shifts)) x where x.why is not null;
end $$;

-- As in 20261231090000, but it skips anyone who would pass a limit.
create or replace function kappy_private.ask_for_cover(p_shift uuid,p_backups_only boolean) returns integer
language plpgsql security definer set search_path='' as $$
declare s public.kappy_calendar_entries; n integer;
begin
 select * into s from public.kappy_calendar_entries where id=p_shift;
 with asked as (
  insert into public.kappy_shift_offers(shift_id,user_id,team_id)
  select s.id,m.user_id,s.team_id from public.kappy_members m
  where m.team_id=s.team_id and m.active and (m.backup or (not p_backups_only and m.role='caregiver')) and m.role<>'family'
   and m.user_id is distinct from s.assigned_to and not kappy_private.is_working(s.team_id,m.user_id,s.id)
   and kappy_private.over_limit(s.id,m.user_id) is null
   and not exists(select 1 from public.kappy_call_outs c where c.shift_id=s.id and c.user_id=m.user_id and c.undone_at is null)
   and not exists(select 1 from public.kappy_calendar_entries e where e.team_id=s.team_id and e.created_by=m.user_id and e.starts_at<s.ends_at and e.ends_at>s.starts_at
    and (e.kind='unavailable' or (e.kind='request' and e.status='approved')))
  on conflict do nothing returning user_id)
 insert into public.kappy_notifications(team_id,recipient_id,kind,title,body)
 select s.team_id,user_id,'schedule_request','Can you take a shift?','Open Calendar to answer.' from asked;
 get diagnostics n=row_count;
 return n;
end $$;
-- As in 20261228200000, with the same check.
create or replace function public.kappy_offer_shift(p_shift uuid,p_people uuid[]) returns integer
language plpgsql security definer set search_path='' as $$
declare s public.kappy_calendar_entries; n integer;
begin
 select * into s from public.kappy_calendar_entries where id=p_shift and kind='shift' for update;
 if s.id is null or not kappy_private.is_admin(s.team_id) then raise exception 'Only the Care Steward can ask'; end if;
 if s.status<>'approved' or s.starts_at<=now() then raise exception 'This shift has started or was cancelled'; end if;
 with asked as (
  insert into public.kappy_shift_offers(shift_id,user_id,team_id)
  select s.id,m.user_id,s.team_id from public.kappy_member_directory(s.team_id) m
  where m.user_id=any(p_people) and m.role<>'family' and m.user_id is distinct from s.assigned_to and not kappy_private.is_working(s.team_id,m.user_id,s.id)
   and kappy_private.over_limit(s.id,m.user_id) is null
  on conflict do nothing returning user_id)
 insert into public.kappy_notifications(team_id,recipient_id,kind,title,body)
 select s.team_id,user_id,'schedule_request','Can you take a shift?','Open Calendar to answer.' from asked;
 get diagnostics n=row_count;
 return n;
end $$;

revoke all on function kappy_private.over_limit(uuid,uuid) from public,anon,authenticated;
revoke all on function public.kappy_set_limits(uuid,uuid,numeric,integer,integer),public.kappy_over_limits(uuid,uuid[]) from public,anon;
grant execute on function public.kappy_set_limits(uuid,uuid,numeric,integer,integer),public.kappy_over_limits(uuid,uuid[]) to authenticated;
commit;
