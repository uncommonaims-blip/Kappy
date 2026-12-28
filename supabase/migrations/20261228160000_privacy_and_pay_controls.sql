-- DRAFT: not applied to the live project. Apply before publishing the matching app version.
begin;

-- 1. Removing a member. The row stays (billing rates and names hang off it); access checks look at "active".
alter table public.kappy_members
  add column active boolean not null default true,
  add column removed_at timestamptz,
  add column removed_by uuid references auth.users(id);

create or replace function kappy_private.is_member(p_team uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(select 1 from public.kappy_members m where m.team_id=p_team and m.user_id=auth.uid() and m.active);
$$;
create or replace function kappy_private.is_admin(p_team uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(select 1 from public.kappy_members m where m.team_id=p_team and m.user_id=auth.uid() and m.active and m.role='admin');
$$;
create or replace function kappy_private.is_payroll_manager(p_team uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.kappy_members m where m.team_id=p_team and m.user_id=(select auth.uid()) and m.active and m.role in ('admin','payroll_manager'))
$$;
create or replace function kappy_private.can_read_conversation(p_id uuid,p_team uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select kappy_private.is_member(p_team) and exists(
  select 1 from public.kappy_conversations c join public.kappy_conversation_members m on m.conversation_id=c.id
  where c.id=p_id and c.team_id=p_team and m.user_id=auth.uid())
$$;
create function kappy_private.is_active_member(p_team uuid,p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.kappy_members m where m.team_id=p_team and m.user_id=p_user and m.active)
$$;
revoke all on function kappy_private.is_active_member(uuid,uuid) from public,anon;
grant execute on function kappy_private.is_active_member(uuid,uuid) to authenticated;

alter policy kappy_activity_events_read on public.kappy_activity_events using(kappy_private.is_member(team_id));
alter policy kappy_activity_events_insert on public.kappy_activity_events
  with check(author_id=(select auth.uid()) and occurred_at<=now()+interval '1 minute' and kappy_private.is_member(team_id));

create or replace function public.kappy_member_directory(p_team uuid) returns table(user_id uuid,role text,display_name text)
language sql stable security definer set search_path='' as $$
 select m.user_id,m.role,left(coalesce(nullif(trim(u.raw_user_meta_data->>'kappy_display_name'),''),nullif(trim(u.raw_user_meta_data->>'full_name'),''),'Caregiver '||left(m.user_id::text,8)),100)
 from public.kappy_members m join auth.users u on u.id=m.user_id
 where m.team_id=p_team and m.active and kappy_private.is_member(p_team)
$$;
-- Admin list that also names former members, for past billing.
create function public.kappy_team_roster(p_team uuid) returns table(user_id uuid,role text,display_name text,active boolean)
language sql stable security definer set search_path='' as $$
 select m.user_id,m.role,left(coalesce(nullif(trim(u.raw_user_meta_data->>'kappy_display_name'),''),nullif(trim(u.raw_user_meta_data->>'full_name'),''),'Caregiver '||left(m.user_id::text,8)),100),m.active
 from public.kappy_members m join auth.users u on u.id=m.user_id
 where m.team_id=p_team and kappy_private.is_admin(p_team)
$$;

-- Returns how many upcoming shifts lost their caregiver.
create function public.kappy_remove_member(p_team uuid,p_user uuid) returns integer
language plpgsql security definer set search_path='' as $$
declare v_open integer;
begin
 -- Serializes removals, so two admins cannot remove each other at once.
 perform 1 from public.kappy_teams where id=p_team for update;
 if not kappy_private.is_admin(p_team) then raise exception 'Admin required'; end if;
 if p_user=auth.uid() then raise exception 'You cannot remove yourself'; end if;
 update public.kappy_members set active=false,removed_at=now(),removed_by=auth.uid()
  where team_id=p_team and user_id=p_user and active;
 if not found then raise exception 'Not a current member'; end if;
 update public.kappy_calendar_entries set assigned_to=null
  where team_id=p_team and assigned_to=p_user and kind='shift' and starts_at>now();
 get diagnostics v_open=row_count;
 -- They would need a new link and a new approval to come back.
 delete from public.kappy_join_requests where team_id=p_team and user_id=p_user;
 delete from public.kappy_team_links where team_id=p_team;
 return v_open;
end $$;

create or replace function kappy_private.notify_schedule_request() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.kind='request' then
  insert into public.kappy_notifications(team_id,recipient_id,kind,title,body)
  select new.team_id,m.user_id,'schedule_request','Schedule request awaiting review',coalesce(new.title,'Schedule request')
  from public.kappy_members m where m.team_id=new.team_id and m.active and m.role='admin' and m.user_id<>new.created_by;
 end if;
 return new;
end $$;
create or replace function kappy_private.notify_timesheet_submission() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.kappy_notifications(team_id,recipient_id,kind,title,body)
 select new.team_id,m.user_id,'timesheet_submitted','Weekly timesheet submitted','Week starting '||new.week_start::text
 from public.kappy_members m where m.team_id=new.team_id and m.active and m.role in ('admin','payroll_manager') and m.user_id<>new.worker_id;
 return new;
end $$;
create or replace function kappy_private.notify_chat() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.kappy_notifications(team_id,recipient_id,kind,title,body)
 select new.team_id,m.user_id,'chat_message','New message','Open Messages to read it.'
 from public.kappy_members m left join public.kappy_chat_preferences p on p.team_id=m.team_id and p.user_id=m.user_id
 where m.team_id=new.team_id and m.active and m.user_id<>new.author_id
  and ((new.conversation_id is null and coalesce(p.shared_enabled,true))
   or (new.conversation_id is not null and coalesce(p.private_enabled,true)
    and exists(select 1 from public.kappy_conversation_members c where c.conversation_id=new.conversation_id and c.user_id=m.user_id)));
 return new;
end $$;

create or replace function public.kappy_create_conversation(p_team uuid,p_title text,p_users uuid[]) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_other uuid;
begin
 if not kappy_private.is_member(p_team) then raise exception 'Not a team member'; end if;
 if p_users is null or cardinality(p_users)<1 or cardinality(p_users)>50
  or exists(select 1 from unnest(p_users) u where u is null or not kappy_private.is_active_member(p_team,u))
  then raise exception 'Invalid participants'; end if;
 if cardinality(p_users)=1 and p_users[1]<>auth.uid() then
  v_other:=p_users[1];
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_team::text||least(auth.uid(),v_other)::text||greatest(auth.uid(),v_other)::text,0));
  select c.id into v_id from public.kappy_conversations c
   where c.team_id=p_team and (select count(*) from public.kappy_conversation_members m where m.conversation_id=c.id)=2
    and exists(select 1 from public.kappy_conversation_members m where m.conversation_id=c.id and m.user_id=auth.uid())
    and exists(select 1 from public.kappy_conversation_members m where m.conversation_id=c.id and m.user_id=v_other)
   order by (select count(*) from public.kappy_messages p where p.conversation_id=c.id) desc,c.id limit 1;
  if v_id is not null then return v_id; end if;
 end if;
 insert into public.kappy_conversations(team_id,title) values(p_team,trim(p_title)) returning id into v_id;
 insert into public.kappy_conversation_members(conversation_id,user_id)
  select v_id,u from (select distinct unnest(p_users||array[auth.uid()]) as u) s;
 return v_id;
end $$;

-- 2. Join requests: links last 14 days (existing ones count from today) and admins see the sign-in email.
alter table public.kappy_team_links add column expires_at timestamptz not null default now()+interval '14 days';

create or replace function public.kappy_team_link(p_team uuid,p_rotate boolean default false) returns uuid
language plpgsql security definer set search_path='' as $$
declare v uuid;
begin
 if not kappy_private.is_admin(p_team) then raise exception 'Admin required'; end if;
 insert into public.kappy_team_links(team_id) values(p_team) on conflict(team_id) do nothing;
 update public.kappy_team_links set token=gen_random_uuid(),expires_at=now()+interval '14 days'
  where team_id=p_team and (p_rotate or expires_at<=now());
 select token into v from public.kappy_team_links where team_id=p_team;
 return v;
end $$;

create or replace function public.kappy_request_join(p_token uuid,p_name text) returns text
language plpgsql security definer set search_path='' as $$
declare t uuid; s text;
begin
 if auth.uid() is null then raise exception 'Sign in first'; end if;
 select team_id into t from public.kappy_team_links where token=p_token and expires_at>now();
 if t is null then raise exception 'This invitation has expired or was replaced. Ask for a new link.'; end if;
 if kappy_private.is_member(t) then return 'approved'; end if;
 insert into public.kappy_join_requests(team_id,user_id,display_name) values(t,auth.uid(),trim(p_name)) on conflict do nothing;
 if found then
  insert into public.kappy_notifications(team_id,recipient_id,kind,title,body)
  select t,user_id,'join_request','New membership request','Open Team to review.' from public.kappy_members where team_id=t and active and role='admin';
 end if;
 select status into s from public.kappy_join_requests where team_id=t and user_id=auth.uid();
 return s;
end $$;

create or replace function public.kappy_review_join(p_team uuid,p_user uuid,p_approve boolean,p_role text default 'caregiver') returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kappy_private.is_admin(p_team) then raise exception 'Admin required'; end if;
 if p_role not in ('caregiver','family','admin') then raise exception 'Invalid role'; end if;
 update public.kappy_join_requests set status=case when p_approve then 'approved' else 'declined' end
  where team_id=p_team and user_id=p_user and status='pending';
 if not found then raise exception 'No pending request'; end if;
 if p_approve then
  insert into public.kappy_members(team_id,user_id,role) values(p_team,p_user,p_role)
  on conflict(team_id,user_id) do update set role=excluded.role,active=true,joined_at=now(),removed_at=null,removed_by=null
   where not kappy_members.active;
 end if;
end $$;

create function public.kappy_pending_requests(p_team uuid) returns table(user_id uuid,display_name text,contact text)
language sql stable security definer set search_path='' as $$
 select r.user_id,r.display_name,coalesce(nullif(u.email,''),nullif(u.phone,''),'No email or phone on file')
 from public.kappy_join_requests r join auth.users u on u.id=r.user_id
 where r.team_id=p_team and r.status='pending' and kappy_private.is_admin(p_team)
$$;

-- 3. Pay: caregivers propose, an admin approves, and rates come only from the admin's list.
--    Records already entered start as pending, so an admin confirms each one once.
alter table public.kappy_shift_amendments
  add column status text not null default 'pending' check(status in ('pending','approved','declined')),
  add column reviewed_by uuid references auth.users(id),
  add column reviewed_at timestamptz;
alter table public.kappy_work_entries
  add column status text not null default 'pending' check(status in ('pending','approved','declined')),
  add column reviewed_by uuid references auth.users(id),
  add column reviewed_at timestamptz;

create function kappy_private.guard_shift_amendment() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if not kappy_private.is_admin(new.team_id) then
  new.status:='pending';
 elsif tg_op='INSERT' or new.status is not distinct from old.status then
  new.status:='approved'; -- an admin's own correction needs no second approval
 end if;
 new.reviewed_by:=case when new.status='pending' then null else auth.uid() end;
 new.reviewed_at:=case when new.status='pending' then null else now() end;
 return new;
end $$;
create trigger guard_shift_amendment before insert or update on public.kappy_shift_amendments
  for each row execute function kappy_private.guard_shift_amendment();

create function kappy_private.guard_work_entry() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 select r.rate into new.hourly_rate from public.kappy_billing_rates r where r.team_id=new.team_id and r.user_id=new.worker_id;
 if new.hourly_rate is null then raise exception 'An administrator needs to set your hourly rate first'; end if;
 new.status:=case when kappy_private.is_admin(new.team_id) then 'approved' else 'pending' end;
 new.reviewed_by:=case when new.status='pending' then null else auth.uid() end;
 new.reviewed_at:=case when new.status='pending' then null else now() end;
 return new;
end $$;
create trigger guard_work_entry before insert on public.kappy_work_entries
  for each row execute function kappy_private.guard_work_entry();
revoke all on function kappy_private.guard_shift_amendment(),kappy_private.guard_work_entry() from public,anon,authenticated;

-- The times are repeated so an admin never approves hours that changed after they looked.
create function public.kappy_review_amendment(p_shift uuid,p_start timestamptz,p_end timestamptz,p_approve boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 update public.kappy_shift_amendments set status=case when p_approve then 'approved' else 'declined' end
  where shift_id=p_shift and kappy_private.is_admin(team_id) and status='pending' and actual_start=p_start and actual_end=p_end;
 if not found then raise exception 'This change was already reviewed or has been edited. Refresh and try again.'; end if;
end $$;
create function public.kappy_review_work_entry(p_id uuid,p_approve boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 update public.kappy_work_entries set status=case when p_approve then 'approved' else 'declined' end,reviewed_by=auth.uid(),reviewed_at=now()
  where id=p_id and kappy_private.is_admin(team_id) and status='pending';
 if not found then raise exception 'This entry was already reviewed. Refresh and try again.'; end if;
end $$;

alter policy amendments_write on public.kappy_shift_amendments
  using(kappy_private.is_admin(team_id) or (worker_id=auth.uid() and kappy_private.is_member(team_id)));

-- 4. Faked records: only an admin can add an already-decided entry, and clients can fill in only the columns the app sends.
alter policy kappy_calendar_insert on public.kappy_calendar_entries with check(
 kappy_private.is_member(team_id) and created_by=auth.uid()
 and (assigned_to is null or kappy_private.is_active_member(team_id,assigned_to))
 and (kappy_private.is_admin(team_id) or (kind<>'shift' and status=case when kind='request' then 'pending' else 'recorded' end)));

revoke all on public.kappy_activity_events from anon;
revoke insert,update,delete,truncate,references,trigger on
  public.kappy_activity_events,public.kappy_work_entries,public.kappy_expenses,public.kappy_weekly_submissions from authenticated;
revoke insert on public.kappy_calendar_entries,public.kappy_messages,public.kappy_wellbeing,public.kappy_payments,public.kappy_billing_statements from authenticated;
revoke insert,update on public.kappy_shift_amendments from authenticated;

grant insert(team_id,author_id,activity_key,activity_label,occurred_at) on public.kappy_activity_events to authenticated;
grant insert(team_id,worker_id,work_date,category,hours,hourly_rate,notes) on public.kappy_work_entries to authenticated;
grant insert(team_id,worker_id,spent_on,category,amount,description,receipt_path) on public.kappy_expenses to authenticated;
grant insert(team_id,worker_id,week_start) on public.kappy_weekly_submissions to authenticated;
grant insert(team_id,created_by,assigned_to,kind,starts_at,ends_at,title,details,status) on public.kappy_calendar_entries to authenticated;
grant insert(team_id,author_id,channel,body,conversation_id) on public.kappy_messages to authenticated;
grant insert(team_id,author_id,observed_on,sleep_minutes,steps,outdoor_minutes,systolic,diastolic,mood,notes) on public.kappy_wellbeing to authenticated;
grant insert(team_id,worker_id,week_start,amount,check_number,written_on,delivery_note,recorded_by) on public.kappy_payments to authenticated;
grant insert(team_id,period_end,snapshot,approved_by) on public.kappy_billing_statements to authenticated;
grant insert(shift_id,team_id,worker_id,actual_start,actual_end,reason),update(shift_id,team_id,worker_id,actual_start,actual_end,reason) on public.kappy_shift_amendments to authenticated;

revoke all on function public.kappy_team_roster(uuid),public.kappy_remove_member(uuid,uuid),public.kappy_pending_requests(uuid),
  public.kappy_review_amendment(uuid,timestamptz,timestamptz,boolean),public.kappy_review_work_entry(uuid,boolean) from public,anon;
grant execute on function public.kappy_team_roster(uuid),public.kappy_remove_member(uuid,uuid),public.kappy_pending_requests(uuid),
  public.kappy_review_amendment(uuid,timestamptz,timestamptz,boolean),public.kappy_review_work_entry(uuid,boolean) to authenticated;

commit;
