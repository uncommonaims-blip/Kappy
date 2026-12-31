-- Apply this before publishing the app version that uses it.
-- 1. Caregivers clock in and out. One person per team is on the clock; clocking in ends the previous person's time.
-- 2. Tap & Track records and check-ins by someone who is not clocked in are marked. They are never refused.
-- Clock times do not change pay: that still follows the calendar and the hour changes the Care Steward approves.
begin;

do $$ begin
 if to_regprocedure('kappy_private.can_fix_entry(uuid,uuid,timestamptz)') is null then raise exception 'Run 20261231080000_correct_care_entries.sql first'; end if;
end $$;

create table public.kappy_clock_entries(
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.kappy_teams(id) on delete cascade,
  user_id uuid not null references auth.users(id),
  started_at timestamptz not null,
  ended_at timestamptz,
  -- The clock-in that ended this one. Empty when the person clocked out themselves.
  ended_by_entry uuid references public.kappy_clock_entries(id) on delete set null,
  corrected_at timestamptz,
  corrected_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  check(ended_at>=started_at)
);
create unique index kappy_clock_one_at_a_time on public.kappy_clock_entries(team_id) where ended_at is null;
create index kappy_clock_team_time on public.kappy_clock_entries(team_id,started_at desc);
alter table public.kappy_clock_entries enable row level security;
revoke all on public.kappy_clock_entries from public,anon,authenticated;
grant select on public.kappy_clock_entries to authenticated;
-- The team sees who is on the clock now. Past times are for the person and the Care Steward.
create policy kappy_clock_read on public.kappy_clock_entries for select to authenticated
  using(kappy_private.is_member(team_id) and (ended_at is null or user_id=(select auth.uid()) or kappy_private.is_admin(team_id)));

-- Every change after the fact, with the times as they were before.
create table kappy_private.clock_history(
  id bigint generated always as identity primary key,
  team_id uuid not null,
  entry_id uuid not null,
  action text not null check(action in ('corrected','removed','undone')),
  actor uuid not null,
  at timestamptz not null default now(),
  before jsonb not null
);
alter table kappy_private.clock_history enable row level security;
revoke all on kappy_private.clock_history from public,anon,authenticated;

-- Refuses times during which someone was already on the clock.
create function kappy_private.check_clock_free(p_team uuid,p_except uuid,p_start timestamptz,p_end timestamptz) returns void
language plpgsql stable security definer set search_path='' as $$
declare v_user uuid; v_name text;
begin
 select c.user_id into v_user from public.kappy_clock_entries c where c.team_id=p_team and c.id is distinct from p_except
  and c.started_at<coalesce(p_end,'infinity') and coalesce(c.ended_at,'infinity')>p_start order by c.started_at limit 1;
 if v_user is null then return; end if;
 select left(coalesce(nullif(trim(u.raw_user_meta_data->>'kappy_display_name'),''),nullif(trim(u.raw_user_meta_data->>'full_name'),''),'another caregiver'),100) into v_name from auth.users u where u.id=v_user;
 raise exception '%',case when v_user=auth.uid() then 'You were already on the clock during these times' else 'These times overlap with '||v_name||'. If '||v_name||'''s times are wrong, those need to be corrected first' end;
end $$;

create function kappy_private.tell_about_clock(p_team uuid,p_user uuid,p_title text) returns void
language sql security definer set search_path='' as $$
 insert into public.kappy_notifications(team_id,recipient_id,kind,title,body)
 select m.team_id,m.user_id,'schedule_decision',p_title,'If that is wrong, open My Hours to correct your clock times.'
 from public.kappy_members m where m.team_id=p_team and m.user_id=p_user and m.active and m.user_id<>auth.uid();
$$;

-- p_at is for someone who forgot to clock in when they started.
create function public.kappy_clock_in(p_team uuid,p_at timestamptz default null) returns public.kappy_clock_entries
language plpgsql security definer set search_path='' as $$
declare v public.kappy_clock_entries; o public.kappy_clock_entries; v_at timestamptz:=coalesce(p_at,now());
begin
 -- One change to a team's clock at a time.
 perform 1 from public.kappy_teams where id=p_team for update;
 if not kappy_private.is_member(p_team) or not exists(select 1 from public.kappy_members m where m.team_id=p_team and m.user_id=auth.uid() and m.role in ('admin','caregiver')) then
  raise exception 'Only caregivers can clock in'; end if;
 if v_at>now()+interval '1 minute' then raise exception 'The time cannot be in the future'; end if;
 v_at:=least(v_at,now());
 select * into o from public.kappy_clock_entries where team_id=p_team and ended_at is null;
 if o.user_id=auth.uid() then return o; end if;
 if o.id is not null then
  if v_at<o.started_at then raise exception 'That is before the person on the clock now started'; end if;
  update public.kappy_clock_entries set ended_at=v_at where id=o.id;
 end if;
 perform kappy_private.check_clock_free(p_team,null,v_at,null);
 insert into public.kappy_clock_entries(team_id,user_id,started_at) values(p_team,auth.uid(),v_at) returning * into v;
 if o.id is not null then
  update public.kappy_clock_entries set ended_by_entry=v.id where id=o.id;
  perform kappy_private.tell_about_clock(p_team,o.user_id,'Your shift ended when the next caregiver clocked in');
 end if;
 return v;
end $$;

create function public.kappy_clock_out(p_team uuid) returns public.kappy_clock_entries
language plpgsql security definer set search_path='' as $$
declare v public.kappy_clock_entries;
begin
 perform 1 from public.kappy_teams where id=p_team for update;
 if not kappy_private.is_member(p_team) then raise exception 'You are not on this team'; end if;
 update public.kappy_clock_entries set ended_at=now() where team_id=p_team and user_id=auth.uid() and ended_at is null returning * into v;
 if v.id is null then raise exception 'You are already clocked out'; end if;
 return v;
end $$;

-- Takes back a mistaken clock-in for 15 minutes, and puts the previous person back on the clock.
create function public.kappy_undo_clock_in(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare v public.kappy_clock_entries; o public.kappy_clock_entries;
begin
 perform 1 from public.kappy_teams where id=(select team_id from public.kappy_clock_entries where id=p_id) for update;
 select * into v from public.kappy_clock_entries where id=p_id;
 if v.id is null or v.user_id<>auth.uid() or not kappy_private.is_member(v.team_id) or v.ended_at is not null or v.created_at<now()-interval '15 minutes' then
  raise exception 'This can no longer be undone. Open My Hours to correct it'; end if;
 select * into o from public.kappy_clock_entries where ended_by_entry=v.id and corrected_at is null;
 insert into kappy_private.clock_history(team_id,entry_id,action,actor,before) values(v.team_id,v.id,'undone',auth.uid(),to_jsonb(v));
 delete from public.kappy_clock_entries where id=v.id;
 if o.id is not null then
  update public.kappy_clock_entries set ended_at=null where id=o.id;
  perform kappy_private.tell_about_clock(o.team_id,o.user_id,'You are still on the clock: that clock-in was a mistake');
 end if;
end $$;

-- Same rule as for care entries: your own for 7 days, the Care Steward anyone's. Without an end, the person stays on the clock.
create function public.kappy_correct_clock(p_id uuid,p_start timestamptz,p_end timestamptz) returns void
language plpgsql security definer set search_path='' as $$
declare v public.kappy_clock_entries;
begin
 perform 1 from public.kappy_teams where id=(select team_id from public.kappy_clock_entries where id=p_id) for update;
 select * into v from public.kappy_clock_entries where id=p_id;
 if v.id is null or not kappy_private.can_fix_entry(v.team_id,v.user_id,v.created_at) then raise exception 'You cannot change these times'; end if;
 if p_start is null or p_start>now() or p_end>now()+interval '1 minute' then raise exception 'The time cannot be in the future'; end if;
 if p_end<=p_start then raise exception 'The finish time must be after the start time'; end if;
 if p_end is null and v.ended_at is not null then raise exception 'Enter when the shift ended'; end if;
 if (v.started_at,v.ended_at) is not distinct from (p_start,p_end) then return; end if;
 perform kappy_private.check_clock_free(v.team_id,v.id,p_start,p_end);
 insert into kappy_private.clock_history(team_id,entry_id,action,actor,before) values(v.team_id,v.id,'corrected',auth.uid(),to_jsonb(v));
 update public.kappy_clock_entries set started_at=p_start,ended_at=p_end,corrected_at=now(),corrected_by=auth.uid() where id=v.id;
 perform kappy_private.tell_about_clock(v.team_id,v.user_id,'The Care Steward corrected your clock times');
end $$;

create function public.kappy_remove_clock(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare v public.kappy_clock_entries;
begin
 perform 1 from public.kappy_teams where id=(select team_id from public.kappy_clock_entries where id=p_id) for update;
 select * into v from public.kappy_clock_entries where id=p_id;
 if v.id is null or not kappy_private.can_fix_entry(v.team_id,v.user_id,v.created_at) then raise exception 'You cannot remove these times'; end if;
 insert into kappy_private.clock_history(team_id,entry_id,action,actor,before) values(v.team_id,v.id,'removed',auth.uid(),to_jsonb(v));
 delete from public.kappy_clock_entries where id=v.id;
 perform kappy_private.tell_about_clock(v.team_id,v.user_id,'The Care Steward removed one of your clock times');
end $$;

-- Empty means the entry is from before this was tracked. No insert or update rights: only the database sets it.
alter table public.kappy_activity_events add column off_shift boolean;
alter table public.kappy_wellbeing add column off_shift boolean;

-- The one rule for "on shift": on the clock now, or on the clock when the care happened.
create function kappy_private.on_shift(p_team uuid,p_user uuid,p_at timestamptz) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.kappy_clock_entries c where c.team_id=p_team and c.user_id=p_user
  and (c.ended_at is null or (p_at>=c.started_at and p_at<=c.ended_at)));
$$;

create function kappy_private.mark_off_shift() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 -- Restoring a removed entry puts back a row with its old created_at. That one keeps the mark it had.
 if new.created_at=now() then
  new.off_shift:=not kappy_private.on_shift(new.team_id,new.author_id,(to_jsonb(new)->>'occurred_at')::timestamptz);
 end if;
 return new;
end $$;
create trigger kappy_activity_off_shift before insert on public.kappy_activity_events for each row execute function kappy_private.mark_off_shift();
create trigger kappy_wellbeing_off_shift before insert on public.kappy_wellbeing for each row execute function kappy_private.mark_off_shift();

-- Lets the app ask before it saves. Answers only about the person who asks.
create function public.kappy_on_shift(p_team uuid,p_at timestamptz default null) returns boolean
language sql stable security definer set search_path='' as $$
 select kappy_private.is_member(p_team) and kappy_private.on_shift(p_team,auth.uid(),p_at);
$$;

revoke all on function kappy_private.check_clock_free(uuid,uuid,timestamptz,timestamptz),kappy_private.tell_about_clock(uuid,uuid,text),kappy_private.on_shift(uuid,uuid,timestamptz),kappy_private.mark_off_shift() from public,anon,authenticated;
revoke all on function public.kappy_clock_in(uuid,timestamptz),public.kappy_clock_out(uuid),public.kappy_undo_clock_in(uuid),public.kappy_correct_clock(uuid,timestamptz,timestamptz),public.kappy_remove_clock(uuid),public.kappy_on_shift(uuid,timestamptz) from public,anon;
grant execute on function public.kappy_clock_in(uuid,timestamptz),public.kappy_clock_out(uuid),public.kappy_undo_clock_in(uuid),public.kappy_correct_clock(uuid,timestamptz,timestamptz),public.kappy_remove_clock(uuid),public.kappy_on_shift(uuid,timestamptz) to authenticated;

commit;
