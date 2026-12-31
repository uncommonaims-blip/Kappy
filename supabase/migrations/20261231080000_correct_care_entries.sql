-- Apply this before publishing the app version that uses it.
-- People can correct or remove a mistaken Tap & Track record or check-in. See docs/deletion-recovery.md.
-- A removed entry leaves its table, so the charts, lists and weekly emails cannot count it. Its copy is kept in a
-- private history and can be put back, with its original id, for 14 days. Nothing is erased, and there is no purge.
begin;

alter table public.kappy_activity_events add column corrected_at timestamptz,add column corrected_by uuid references auth.users(id);
alter table public.kappy_wellbeing add column corrected_at timestamptz,add column corrected_by uuid references auth.users(id);

-- Every correction, removal and restore, with the entry as it was before. The app reads it only through kappy_care_changes.
create table kappy_private.care_entry_history(
  id bigint generated always as identity primary key,
  team_id uuid not null,
  kind text not null check(kind in ('activity','checkin')),
  entry_id uuid not null,
  author_id uuid not null,
  action text not null check(action in ('corrected','removed','restored')),
  actor uuid not null,
  at timestamptz not null default now(),
  before jsonb not null
);
create index care_entry_history_team on kappy_private.care_entry_history(team_id,at desc);
create index care_entry_history_entry on kappy_private.care_entry_history(entry_id,id);
alter table kappy_private.care_entry_history enable row level security;
revoke all on kappy_private.care_entry_history from public,anon,authenticated;

-- The one rule for who may fix what: the Care Steward anything, everyone else what they recorded in the last 7 days.
create function kappy_private.can_fix_entry(p_team uuid,p_author uuid,p_created timestamptz) returns boolean
language sql stable security definer set search_path='' as $$
 select kappy_private.is_admin(p_team) or (p_author=auth.uid() and kappy_private.is_member(p_team) and p_created>now()-interval '7 days');
$$;
revoke all on function kappy_private.can_fix_entry(uuid,uuid,timestamptz) from public,anon,authenticated;

-- "Add details" still fills in an empty tap directly. Changing details that are already there goes through the history.
alter policy kappy_activity_events_details on public.kappy_activity_events
  using(author_id=(select auth.uid()) and kappy_private.is_member(team_id) and created_at>now()-interval '1 hour' and amount is null and details is null and corrected_at is null);

create function public.kappy_correct_activity(p_id uuid,p_at timestamptz,p_amount numeric,p_details text) returns void
language plpgsql security definer set search_path='' as $$
declare v public.kappy_activity_events; v_details text:=nullif(trim(p_details),'');
begin
 select * into v from public.kappy_activity_events where id=p_id for update;
 if v.id is null or not kappy_private.can_fix_entry(v.team_id,v.author_id,v.created_at) then raise exception 'You cannot change this entry'; end if;
 if p_at is null or p_at>now()+interval '1 minute' then raise exception 'The time cannot be in the future'; end if;
 if (v.occurred_at,v.amount,v.details) is not distinct from (p_at,p_amount,v_details) then return; end if;
 insert into kappy_private.care_entry_history(team_id,kind,entry_id,author_id,action,actor,before) values(v.team_id,'activity',v.id,v.author_id,'corrected',auth.uid(),to_jsonb(v));
 update public.kappy_activity_events set occurred_at=p_at,amount=p_amount,details=v_details,corrected_at=now(),corrected_by=auth.uid() where id=v.id;
end $$;

create function public.kappy_correct_checkin(p_id uuid,p_on date,p_mood text,p_steps integer) returns void
language plpgsql security definer set search_path='' as $$
declare v public.kappy_wellbeing;
begin
 select * into v from public.kappy_wellbeing where id=p_id for update;
 if v.id is null or not kappy_private.can_fix_entry(v.team_id,v.author_id,v.created_at) then raise exception 'You cannot change this entry'; end if;
 -- A day of slack, because the person's date can be ahead of the database's.
 if p_on is null or p_on>current_date+1 then raise exception 'The date cannot be in the future'; end if;
 if (v.observed_on,v.mood,v.steps) is not distinct from (p_on,p_mood,p_steps) then return; end if;
 insert into kappy_private.care_entry_history(team_id,kind,entry_id,author_id,action,actor,before) values(v.team_id,'checkin',v.id,v.author_id,'corrected',auth.uid(),to_jsonb(v));
 update public.kappy_wellbeing set observed_on=p_on,mood=p_mood,steps=p_steps,corrected_at=now(),corrected_by=auth.uid() where id=v.id;
end $$;

-- Returns the number that kappy_restore_care_entry needs to put it back.
create function public.kappy_remove_care_entry(p_kind text,p_id uuid) returns bigint
language plpgsql security definer set search_path='' as $$
declare v_team uuid; v_author uuid; v_created timestamptz; v_before jsonb; v_change bigint;
begin
 if p_kind='activity' then
  select team_id,author_id,created_at,to_jsonb(e) into v_team,v_author,v_created,v_before from public.kappy_activity_events e where id=p_id for update;
 elsif p_kind='checkin' then
  select team_id,author_id,created_at,to_jsonb(e) into v_team,v_author,v_created,v_before from public.kappy_wellbeing e where id=p_id for update;
 end if;
 if v_team is null or not kappy_private.can_fix_entry(v_team,v_author,v_created) then raise exception 'You cannot remove this entry'; end if;
 insert into kappy_private.care_entry_history(team_id,kind,entry_id,author_id,action,actor,before) values(v_team,p_kind,p_id,v_author,'removed',auth.uid(),v_before) returning id into v_change;
 if p_kind='activity' then delete from public.kappy_activity_events where id=p_id; else delete from public.kappy_wellbeing where id=p_id; end if;
 return v_change;
end $$;

-- What changed in the last 14 days. The Care Steward sees everything; others see changes to what they recorded.
-- The Care Steward can put back anything; others only what they removed themselves.
create function public.kappy_care_changes(p_team uuid)
returns table(change_id bigint,kind text,action text,actor uuid,changed_at timestamptz,before jsonb,restore_until timestamptz)
language sql stable security definer set search_path='' as $$
 select h.id,h.kind,h.action,h.actor,h.at,h.before,
  case when h.action='removed' and (kappy_private.is_admin(p_team) or (h.actor=auth.uid() and h.author_id=auth.uid())) then h.at+interval '14 days' end
 from kappy_private.care_entry_history h
 where h.team_id=p_team and h.at>now()-interval '14 days' and kappy_private.is_member(p_team)
  and (kappy_private.is_admin(p_team) or h.author_id=auth.uid())
  and (h.action='corrected' or (h.action='removed' and not exists(select 1 from kappy_private.care_entry_history r where r.entry_id=h.entry_id and r.action='restored' and r.id>h.id)))
 order by h.at desc,h.id desc limit 200
$$;

create function public.kappy_restore_care_entry(p_change bigint) returns void
language plpgsql security definer set search_path='' as $$
declare h kappy_private.care_entry_history;
begin
 select * into h from kappy_private.care_entry_history where id=p_change and action='removed' for update;
 if h.id is null or not (kappy_private.is_admin(h.team_id) or (h.actor=auth.uid() and h.author_id=auth.uid() and kappy_private.is_member(h.team_id))) then raise exception 'You cannot put this entry back'; end if;
 if h.at<=now()-interval '14 days' or exists(select 1 from kappy_private.care_entry_history r where r.entry_id=h.entry_id and r.id>h.id) then raise exception 'This entry can no longer be put back'; end if;
 if h.kind='activity' then insert into public.kappy_activity_events select (jsonb_populate_record(null::public.kappy_activity_events,h.before)).*;
 else insert into public.kappy_wellbeing select (jsonb_populate_record(null::public.kappy_wellbeing,h.before)).*; end if;
 insert into kappy_private.care_entry_history(team_id,kind,entry_id,author_id,action,actor,before) values(h.team_id,h.kind,h.entry_id,h.author_id,'restored',auth.uid(),h.before);
end $$;

revoke all on function public.kappy_correct_activity(uuid,timestamptz,numeric,text),public.kappy_correct_checkin(uuid,date,text,integer),public.kappy_remove_care_entry(text,uuid),public.kappy_care_changes(uuid),public.kappy_restore_care_entry(bigint) from public,anon;
grant execute on function public.kappy_correct_activity(uuid,timestamptz,numeric,text),public.kappy_correct_checkin(uuid,date,text,integer),public.kappy_remove_care_entry(text,uuid),public.kappy_care_changes(uuid),public.kappy_restore_care_entry(bigint) to authenticated;

commit;
