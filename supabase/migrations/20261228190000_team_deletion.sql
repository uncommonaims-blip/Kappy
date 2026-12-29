-- DRAFT: not applied to the live project.
-- Deleting a team hides it and everything in it; nothing is erased. An admin of that team can restore it for 14 days.
-- There is no permanent purge yet: see docs/deletion-recovery.md for what must be settled first.
begin;

alter table public.kappy_teams
  add column deleted_at timestamptz,
  add column deleted_by uuid references auth.users(id);

-- Who deleted or restored what, and when. The app cannot read or write this.
create table kappy_private.team_deletion_log(
  id bigint generated always as identity primary key,
  team_id uuid not null references public.kappy_teams(id),
  action text not null check(action in ('deleted','restored')),
  actor uuid not null references auth.users(id),
  at timestamptz not null default now(),
  restore_until timestamptz
);
alter table kappy_private.team_deletion_log enable row level security;
revoke all on kappy_private.team_deletion_log from public,anon,authenticated;

-- Every access rule goes through these three, so a deleted team closes everywhere at once.
create or replace function kappy_private.is_member(p_team uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(select 1 from public.kappy_members m join public.kappy_teams t on t.id=m.team_id
  where m.team_id=p_team and m.user_id=auth.uid() and m.active and t.deleted_at is null);
$$;
create or replace function kappy_private.is_admin(p_team uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(select 1 from public.kappy_members m join public.kappy_teams t on t.id=m.team_id
  where m.team_id=p_team and m.user_id=auth.uid() and m.active and m.role='admin' and t.deleted_at is null);
$$;
create or replace function kappy_private.is_payroll_manager(p_team uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.kappy_members m join public.kappy_teams t on t.id=m.team_id
  where m.team_id=p_team and m.user_id=(select auth.uid()) and m.active and m.role in ('admin','payroll_manager') and t.deleted_at is null)
$$;

create or replace function public.kappy_request_join(p_token uuid,p_name text) returns text
language plpgsql security definer set search_path='' as $$
declare t uuid; s text;
begin
 if auth.uid() is null then raise exception 'Sign in first'; end if;
 select l.team_id into t from public.kappy_team_links l join public.kappy_teams g on g.id=l.team_id
  where l.token=p_token and l.expires_at>now() and g.deleted_at is null;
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

-- The typed name is checked here too, so a slip in the app cannot delete the wrong team.
create function public.kappy_delete_team(p_team uuid,p_name text) returns timestamptz
language plpgsql security definer set search_path='' as $$
declare v_name text; v_until timestamptz:=now()+interval '14 days';
begin
 select name into v_name from public.kappy_teams where id=p_team for update;
 if not kappy_private.is_admin(p_team) then raise exception 'Admin required'; end if;
 if lower(trim(p_name)) is distinct from lower(v_name) then raise exception 'That name does not match this team'; end if;
 update public.kappy_teams set deleted_at=now(),deleted_by=auth.uid() where id=p_team;
 insert into kappy_private.team_deletion_log(team_id,action,actor,restore_until) values(p_team,'deleted',auth.uid(),v_until);
 return v_until;
end $$;

-- Deleted teams the caller belonged to. Members see that it happened; only its admins can restore it.
create function public.kappy_deleted_teams() returns table(team_id uuid,name text,deleted_by_name text,deleted_at timestamptz,restore_until timestamptz,can_restore boolean)
language sql stable security definer set search_path='' as $$
 select t.id,t.name,left(coalesce(nullif(trim(u.raw_user_meta_data->>'kappy_display_name'),''),nullif(trim(u.raw_user_meta_data->>'full_name'),''),'An administrator'),100),
  t.deleted_at,t.deleted_at+interval '14 days',m.role='admin'
 from public.kappy_teams t join public.kappy_members m on m.team_id=t.id left join auth.users u on u.id=t.deleted_by
 where m.user_id=auth.uid() and m.active and t.deleted_at>now()-interval '14 days'
 order by t.deleted_at desc
$$;

create function public.kappy_restore_team(p_team uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.kappy_teams where id=p_team for update;
 if not exists(select 1 from public.kappy_members m where m.team_id=p_team and m.user_id=auth.uid() and m.active and m.role='admin') then raise exception 'Admin required'; end if;
 update public.kappy_teams set deleted_at=null,deleted_by=null where id=p_team and deleted_at>now()-interval '14 days';
 if not found then raise exception 'This team can no longer be restored here'; end if;
 insert into kappy_private.team_deletion_log(team_id,action,actor) values(p_team,'restored',auth.uid());
end $$;

revoke all on function public.kappy_delete_team(uuid,text),public.kappy_deleted_teams(),public.kappy_restore_team(uuid) from public,anon;
grant execute on function public.kappy_delete_team(uuid,text),public.kappy_deleted_teams(),public.kappy_restore_team(uuid) to authenticated;

commit;
