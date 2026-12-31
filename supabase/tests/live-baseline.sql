-- TEST ONLY. Rebuilds, in an empty local Postgres, the parts of the live database that no migration file in this
-- repository creates. Written from the live definitions read on 2026-12-28. Never run this on the live project.
do $$ begin
 if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
 if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
 if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
-- Minimal stand-ins for what Supabase provides.
create schema auth;create schema storage;create schema kappy_private;
create table auth.users(id uuid primary key,email text,phone text,raw_user_meta_data jsonb not null default '{}');
create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text,created_at timestamptz not null default now());
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
create publication supabase_realtime;
grant usage on schema auth,storage to anon,authenticated,service_role;
grant select,insert,delete on storage.objects to authenticated;
grant usage on schema kappy_private to authenticated;
alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;

create table public.kappy_teams(id uuid primary key default gen_random_uuid(),name text not null check(length(trim(name)) between 1 and 100),created_by uuid not null references auth.users(id),created_at timestamptz not null default now());
create table public.kappy_members(team_id uuid not null references public.kappy_teams(id) on delete cascade,user_id uuid not null references auth.users(id) on delete cascade,role text not null check(role in ('admin','caregiver','family')),joined_at timestamptz not null default now(),primary key(team_id,user_id));
create table public.kappy_invitations(id uuid primary key default gen_random_uuid(),team_id uuid not null references public.kappy_teams(id) on delete cascade,email text not null,role text not null check(role in ('admin','caregiver','family')),token_hash text not null unique,created_by uuid not null references auth.users(id),created_at timestamptz not null default now(),expires_at timestamptz not null default now()+interval '7 days',accepted_at timestamptz);
create table public.kappy_calendar_entries(id uuid primary key default gen_random_uuid(),team_id uuid not null references public.kappy_teams(id) on delete cascade,created_by uuid not null references auth.users(id),assigned_to uuid references auth.users(id),kind text not null check(kind in ('shift','available','unavailable','request','event')),starts_at timestamptz not null,ends_at timestamptz not null,title text not null default '',details text not null default '',status text not null default 'recorded' check(status in ('recorded','pending','approved','declined')),created_at timestamptz not null default now(),check(ends_at>starts_at));
create index kappy_calendar_team_time on public.kappy_calendar_entries(team_id,starts_at);
create table public.kappy_messages(id uuid primary key default gen_random_uuid(),team_id uuid not null references public.kappy_teams(id) on delete cascade,author_id uuid not null references auth.users(id),channel text not null default 'general' check(channel in ('general','nutrition','sleep')),body text not null check(length(trim(body)) between 1 and 5000),created_at timestamptz not null default now());
create index kappy_messages_team_time on public.kappy_messages(team_id,created_at);
create table public.kappy_wellbeing(id uuid primary key default gen_random_uuid(),team_id uuid not null references public.kappy_teams(id) on delete cascade,author_id uuid not null references auth.users(id),observed_on date not null,sleep_minutes integer check(sleep_minutes between 0 and 1440),steps integer check(steps between 0 and 200000),outdoor_minutes integer check(outdoor_minutes between 0 and 1440),systolic integer check(systolic between 40 and 300),diastolic integer check(diastolic between 20 and 200),mood text check(mood in ('great','good','okay','low','difficult')),notes text not null default '',created_at timestamptz not null default now());
create index kappy_wellbeing_team_date on public.kappy_wellbeing(team_id,observed_on);

create function kappy_private.is_member(p_team uuid) returns boolean language sql stable security definer set search_path='' as $$ select auth.uid() is not null and exists(select 1 from public.kappy_members m where m.team_id=p_team and m.user_id=auth.uid()); $$;
create function kappy_private.is_admin(p_team uuid) returns boolean language sql stable security definer set search_path='' as $$ select auth.uid() is not null and exists(select 1 from public.kappy_members m where m.team_id=p_team and m.user_id=auth.uid() and m.role='admin'); $$;
revoke all on function kappy_private.is_member(uuid),kappy_private.is_admin(uuid) from public;
grant execute on function kappy_private.is_member(uuid),kappy_private.is_admin(uuid) to authenticated;
create function public.kappy_create_team(p_name text) returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 if p_name is null or length(trim(p_name)) not between 1 and 100 then raise exception 'Invalid team name'; end if;
 insert into public.kappy_teams(name,created_by) values(trim(p_name),auth.uid()) returning id into v_id;
 insert into public.kappy_members(team_id,user_id,role) values(v_id,auth.uid(),'admin');
 return v_id;
end; $$;
revoke all on function public.kappy_create_team(text) from public,anon;

alter table public.kappy_teams enable row level security;
alter table public.kappy_members enable row level security;
alter table public.kappy_invitations enable row level security;
alter table public.kappy_calendar_entries enable row level security;
alter table public.kappy_messages enable row level security;
alter table public.kappy_wellbeing enable row level security;
revoke all on public.kappy_teams,public.kappy_members,public.kappy_invitations,public.kappy_calendar_entries,public.kappy_messages,public.kappy_wellbeing from anon,authenticated;
grant select on public.kappy_teams,public.kappy_members,public.kappy_invitations to authenticated;
grant select,insert,update,delete on public.kappy_calendar_entries to authenticated;
grant select,insert on public.kappy_messages,public.kappy_wellbeing to authenticated;
create policy kappy_teams_select on public.kappy_teams for select to authenticated using(kappy_private.is_member(id));
create policy kappy_members_select on public.kappy_members for select to authenticated using(kappy_private.is_member(team_id));
create policy kappy_invitations_select on public.kappy_invitations for select to authenticated using(kappy_private.is_admin(team_id));
create policy kappy_calendar_select on public.kappy_calendar_entries for select to authenticated using(kappy_private.is_member(team_id));
create policy kappy_calendar_insert on public.kappy_calendar_entries for insert to authenticated with check(kappy_private.is_member(team_id) and created_by=auth.uid() and (assigned_to is null or exists(select 1 from public.kappy_members m where m.team_id=kappy_calendar_entries.team_id and m.user_id=kappy_calendar_entries.assigned_to)) and (kind<>'shift' or kappy_private.is_admin(team_id)));
create policy kappy_calendar_update on public.kappy_calendar_entries for update to authenticated using(kappy_private.is_admin(team_id)) with check(kappy_private.is_admin(team_id));
create policy kappy_calendar_delete on public.kappy_calendar_entries for delete to authenticated using(kappy_private.is_admin(team_id));
create policy kappy_messages_select on public.kappy_messages for select to authenticated using(kappy_private.is_member(team_id));
create policy kappy_messages_insert on public.kappy_messages for insert to authenticated with check(kappy_private.is_member(team_id) and author_id=auth.uid());
create policy kappy_wellbeing_select on public.kappy_wellbeing for select to authenticated using(kappy_private.is_member(team_id));
create policy kappy_wellbeing_insert on public.kappy_wellbeing for insert to authenticated with check(kappy_private.is_member(team_id) and author_id=auth.uid());
