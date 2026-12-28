-- DRAFT: not applied to the live project. Apply before publishing the matching app version. Needs 20261228170000 first.
-- Shift offers: the Care Steward asks caregivers whether they can take a shift, and they answer yes or no.
-- A yes does not assign the shift. The Care Steward still approves who works it.
begin;
create table public.kappy_shift_offers(
 shift_id uuid not null references public.kappy_calendar_entries(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 team_id uuid not null references public.kappy_teams(id) on delete cascade,
 answer text not null default 'waiting' check(answer in ('waiting','yes','no')),
 asked_at timestamptz not null default now(),
 answered_at timestamptz,
 primary key(shift_id,user_id));
create index kappy_shift_offers_team on public.kappy_shift_offers(team_id);
alter table public.kappy_shift_offers enable row level security;
-- Read only for the app. Every change goes through the functions below.
revoke all on public.kappy_shift_offers from anon,authenticated;
grant select on public.kappy_shift_offers to authenticated;
create policy shift_offers_read on public.kappy_shift_offers for select to authenticated
 using(kappy_private.is_admin(team_id) or (user_id=(select auth.uid()) and kappy_private.is_member(team_id)));

create function kappy_private.is_working(p_team uuid,p_user uuid,p_shift uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.kappy_calendar_entries s join public.kappy_calendar_entries e on e.team_id=s.team_id and e.id<>s.id
  where s.id=p_shift and s.team_id=p_team and e.kind='shift' and e.status='approved' and e.assigned_to=p_user and e.starts_at<s.ends_at and e.ends_at>s.starts_at)
$$;
-- Ends the asking for a shift, and tells anyone who said yes but was not chosen.
create function kappy_private.close_shift_offers(p_shift uuid,p_chosen uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 insert into public.kappy_notifications(team_id,recipient_id,kind,title,body)
 select team_id,user_id,'schedule_decision','A shift you said yes to is no longer open','Thank you for offering.' from public.kappy_shift_offers
 where shift_id=p_shift and answer='yes' and user_id is distinct from p_chosen;
 delete from public.kappy_shift_offers where shift_id=p_shift;
end $$;
create function kappy_private.shift_was_assigned() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform kappy_private.close_shift_offers(new.id,new.assigned_to);
 return new;
end $$;
create trigger shift_was_assigned after update of assigned_to on public.kappy_calendar_entries for each row
 when(new.kind='shift' and new.assigned_to is not null and new.assigned_to is distinct from old.assigned_to) execute function kappy_private.shift_was_assigned();
revoke all on function kappy_private.is_working(uuid,uuid,uuid),kappy_private.close_shift_offers(uuid,uuid),kappy_private.shift_was_assigned() from public,anon,authenticated;

-- Returns how many people were newly asked. Anyone already asked, or already working then, is skipped.
create function public.kappy_offer_shift(p_shift uuid,p_people uuid[]) returns integer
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
  on conflict do nothing returning user_id)
 insert into public.kappy_notifications(team_id,recipient_id,kind,title,body)
 select s.team_id,user_id,'schedule_request','Can you take a shift?','Open Calendar to answer.' from asked;
 get diagnostics n=row_count;
 return n;
end $$;

create function public.kappy_answer_offer(p_shift uuid,p_yes boolean) returns void
language plpgsql security definer set search_path='' as $$
declare s public.kappy_calendar_entries; v_name text; v_title text;
begin
 select * into s from public.kappy_calendar_entries where id=p_shift for update;
 if p_yes is null or s.id is null or s.status<>'approved' or s.starts_at<=now() or not kappy_private.is_member(s.team_id)
  or not exists(select 1 from public.kappy_shift_offers o where o.shift_id=p_shift and o.user_id=auth.uid())
  then raise exception 'This shift is no longer open'; end if;
 if p_yes and kappy_private.is_working(s.team_id,auth.uid(),s.id) then raise exception 'You are already working then'; end if;
 update public.kappy_shift_offers set answer=case when p_yes then 'yes' else 'no' end,answered_at=now()
  where shift_id=p_shift and user_id=auth.uid() and answer<>case when p_yes then 'yes' else 'no' end;
 if not found then return; end if;
 if p_yes then
  select display_name into v_name from public.kappy_member_directory(s.team_id) where user_id=auth.uid();
  v_title:=v_name||' can take a shift';
 elsif not exists(select 1 from public.kappy_shift_offers where shift_id=p_shift and answer<>'no') then
  v_title:='Everyone asked said no to a shift';
 else return; end if;
 insert into public.kappy_notifications(team_id,recipient_id,kind,title,body)
 select s.team_id,m.user_id,'schedule_request',v_title,'Open Calendar to decide.' from public.kappy_members m
 where m.team_id=s.team_id and m.active and m.role='admin' and m.user_id<>auth.uid();
end $$;

-- Gives an open shift to someone.
create function public.kappy_assign_open_shift(p_shift uuid,p_person uuid) returns void
language plpgsql security definer set search_path='' as $$
declare s public.kappy_calendar_entries;
begin
 select * into s from public.kappy_calendar_entries where id=p_shift and kind='shift';
 if s.id is null or not kappy_private.is_admin(s.team_id) then raise exception 'Only the Care Steward can assign this shift'; end if;
 -- The same lock as kappy_decide_request, so two decisions cannot give one person overlapping shifts.
 perform 1 from public.kappy_teams where id=s.team_id for update;
 if not kappy_private.is_active_member(s.team_id,p_person) then raise exception 'That person is no longer on the team'; end if;
 if kappy_private.is_working(s.team_id,p_person,s.id) then raise exception 'That person is already working then'; end if;
 update public.kappy_calendar_entries set assigned_to=p_person where id=s.id and assigned_to is null and status='approved' and starts_at>now();
 if not found then raise exception 'This shift is no longer open. Refresh and try again.'; end if;
 if p_person<>auth.uid() then
  insert into public.kappy_notifications(team_id,recipient_id,kind,title,body) values(s.team_id,p_person,'schedule_decision','You have a new shift','Open Calendar to see it.');
 end if;
end $$;

-- The same as in 20261228170000, except that it also ends the asking for shifts that stay with the requester.
create or replace function public.kappy_decide_request(p_request uuid,p_approve boolean,p_from timestamptz default null,p_to timestamptz default null,p_changes jsonb default '[]') returns void
language plpgsql security definer set search_path='' as $$
declare r public.kappy_calendar_entries; s public.kappy_calendar_entries; c record;
begin
 select * into r from public.kappy_calendar_entries where id=p_request and kind='request';
 if r.id is null or not kappy_private.is_admin(r.team_id) then raise exception 'Only the Care Steward can decide this request'; end if;
 -- One decision at a time per team, so two approvals cannot give one person overlapping shifts.
 perform 1 from public.kappy_teams where id=r.team_id for update;
 update public.kappy_calendar_entries set status=case when p_approve then 'approved' else 'declined' end where id=p_request and status='pending';
 if not found then raise exception 'This request was already decided. Refresh and try again.'; end if;
 if not p_approve then
  perform kappy_private.close_shift_offers(e.id,null) from public.kappy_calendar_entries e where e.team_id=r.team_id and e.kind='shift' and e.assigned_to=r.created_by and e.starts_at<coalesce(p_to,r.ends_at) and e.ends_at>coalesce(p_from,r.starts_at);
  return;
 end if;
 if p_from is null or p_to is null or p_from>r.starts_at or p_to<r.ends_at then raise exception 'The requested days are missing'; end if;
 if exists(select 1 from public.kappy_calendar_entries e where e.team_id=r.team_id and e.kind='shift' and e.status='approved' and e.assigned_to=r.created_by
   and e.starts_at>now() and e.starts_at<p_to and e.ends_at>p_from and not exists(select 1 from jsonb_array_elements(p_changes) x where (x->>'shift')::uuid=e.id))
  then raise exception 'The schedule changed since you opened this. Refresh and try again.'; end if;
 for c in select (x->>'shift')::uuid as shift,(x->>'to')::uuid as person from jsonb_array_elements(p_changes) x loop
  select * into s from public.kappy_calendar_entries where id=c.shift for update;
  if s.id is null or s.team_id<>r.team_id or s.kind<>'shift' or s.status<>'approved' or s.assigned_to is distinct from r.created_by
   or s.starts_at<=now() or s.starts_at>=p_to or s.ends_at<=p_from
   then raise exception 'The schedule changed since you opened this. Refresh and try again.'; end if;
  continue when c.person=r.created_by;
  if c.person is not null then
   if not exists(select 1 from public.kappy_member_directory(r.team_id) m where m.user_id=c.person) then raise exception 'That person is no longer on the team'; end if;
   if exists(select 1 from public.kappy_calendar_entries e where e.team_id=r.team_id and e.kind='shift' and e.status='approved' and e.assigned_to=c.person and e.starts_at<s.ends_at and e.ends_at>s.starts_at)
    then raise exception 'That person is already working then'; end if;
  end if;
  update public.kappy_calendar_entries set assigned_to=c.person where id=s.id;
  if c.person<>auth.uid() then
   insert into public.kappy_notifications(team_id,recipient_id,kind,title,body) values(r.team_id,c.person,'schedule_decision','You have a new shift','Open Calendar to see it.');
  end if;
 end loop;
 -- Shifts that stayed with the requester no longer need anyone.
 perform kappy_private.close_shift_offers(e.id,null) from public.kappy_calendar_entries e where e.team_id=r.team_id and e.kind='shift' and e.assigned_to=r.created_by and e.starts_at<coalesce(p_to,r.ends_at) and e.ends_at>coalesce(p_from,r.starts_at);
end $$;

revoke all on function public.kappy_offer_shift(uuid,uuid[]),public.kappy_answer_offer(uuid,boolean),public.kappy_assign_open_shift(uuid,uuid) from public,anon;
grant execute on function public.kappy_offer_shift(uuid,uuid[]),public.kappy_answer_offer(uuid,boolean),public.kappy_assign_open_shift(uuid,uuid) to authenticated;
commit;
