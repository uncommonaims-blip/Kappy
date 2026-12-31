-- Apply this before publishing the app version that uses it.
-- Tap & Track records and check-ins made by someone who is not on shift are marked. They are never refused.
begin;

-- Empty means the entry is from before this was tracked. No insert or update rights: only the database sets it.
alter table public.kappy_activity_events add column off_shift boolean;
alter table public.kappy_wellbeing add column off_shift boolean;

-- The one rule for "on shift": an approved shift on the calendar in this person's name, now or when the care happened,
-- with 15 minutes on either side for arriving early and handing over.
create function kappy_private.on_shift(p_team uuid,p_user uuid,p_at timestamptz) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.kappy_calendar_entries c
  where c.team_id=p_team and c.assigned_to=p_user and c.kind='shift' and c.status='approved'
   and ((now()>=c.starts_at-interval '15 minutes' and now()<c.ends_at+interval '15 minutes')
     or (p_at>=c.starts_at-interval '15 minutes' and p_at<c.ends_at+interval '15 minutes')));
$$;
revoke all on function kappy_private.on_shift(uuid,uuid,timestamptz) from public,anon,authenticated;

create function kappy_private.mark_off_shift() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 -- Restoring a removed entry puts back a row with its old created_at. That one keeps the mark it had.
 if new.created_at=now() then
  new.off_shift:=not kappy_private.on_shift(new.team_id,new.author_id,(to_jsonb(new)->>'occurred_at')::timestamptz);
 end if;
 return new;
end $$;
revoke all on function kappy_private.mark_off_shift() from public,anon,authenticated;
create trigger kappy_activity_off_shift before insert on public.kappy_activity_events for each row execute function kappy_private.mark_off_shift();
create trigger kappy_wellbeing_off_shift before insert on public.kappy_wellbeing for each row execute function kappy_private.mark_off_shift();

-- Lets the app ask before it saves. Answers only about the person who asks.
create function public.kappy_on_shift(p_team uuid,p_at timestamptz default null) returns boolean
language sql stable security definer set search_path='' as $$
 select kappy_private.is_member(p_team) and kappy_private.on_shift(p_team,auth.uid(),p_at);
$$;
revoke all on function public.kappy_on_shift(uuid,timestamptz) from public,anon;
grant execute on function public.kappy_on_shift(uuid,timestamptz) to authenticated;

commit;
