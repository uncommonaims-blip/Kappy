-- DRAFT: not applied to the live project. Apply this before publishing the app version that uses it.
-- 1. Tap & Track records can carry an amount and a short detail. 2. Each team can set its own ideal ranges.
begin;

alter table public.kappy_activity_events
  add column amount numeric check(amount>0 and amount<=1440),
  add column details text check(char_length(details) between 1 and 500);
grant insert(amount,details) on public.kappy_activity_events to authenticated;

-- "Add details" right after a tap: only the person who tapped, only those two columns, only for an hour.
grant update(amount,details) on public.kappy_activity_events to authenticated;
create policy kappy_activity_events_details on public.kappy_activity_events for update to authenticated
  using(author_id=(select auth.uid()) and kappy_private.is_member(team_id) and created_at>now()-interval '1 hour')
  with check(author_id=(select auth.uid()) and kappy_private.is_member(team_id));

create function kappy_private.can_set_ranges(p_team uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select kappy_private.is_member(p_team) and exists(select 1 from public.kappy_members m
  where m.team_id=p_team and m.user_id=auth.uid() and m.active and m.role in ('admin','family'));
$$;
revoke all on function kappy_private.can_set_ranges(uuid) from public,anon;
grant execute on function kappy_private.can_set_ranges(uuid) to authenticated;

-- A daily range per item. There are no built-in targets: a team without a row simply has no range.
create table public.kappy_care_ranges(
  team_id uuid not null references public.kappy_teams(id) on delete cascade,
  activity_key text not null check(activity_key ~ '^[a-z][a-z0-9_]{0,39}$'),
  low numeric not null check(low>=0),
  high numeric not null check(high>0 and high<=1440),
  updated_by uuid not null default auth.uid() references auth.users(id),
  updated_at timestamptz not null default now(),
  primary key(team_id,activity_key),
  check(low<=high)
);
alter table public.kappy_care_ranges enable row level security;
revoke all on public.kappy_care_ranges from public,anon,authenticated;
grant select,delete on public.kappy_care_ranges to authenticated;
grant insert(team_id,activity_key,low,high,updated_by,updated_at),update(team_id,activity_key,low,high,updated_by,updated_at) on public.kappy_care_ranges to authenticated;
create policy kappy_care_ranges_read on public.kappy_care_ranges for select to authenticated using(kappy_private.is_member(team_id));
create policy kappy_care_ranges_insert on public.kappy_care_ranges for insert to authenticated
  with check(kappy_private.can_set_ranges(team_id) and updated_by=(select auth.uid()));
create policy kappy_care_ranges_update on public.kappy_care_ranges for update to authenticated
  using(kappy_private.can_set_ranges(team_id)) with check(kappy_private.can_set_ranges(team_id) and updated_by=(select auth.uid()));
create policy kappy_care_ranges_delete on public.kappy_care_ranges for delete to authenticated using(kappy_private.can_set_ranges(team_id));

commit;
