-- DRAFT: not applied to the live project. Apply before publishing the matching app version. Needs 20261228200000 and 20261228210000.
-- Call-outs and backups: a caregiver says "I can't make this shift", Kappy asks the backups, then everyone else, then tells
-- the Care Steward if nobody can. A yes still never assigns the shift; the Care Steward does.
begin;
alter table public.kappy_members add column backup boolean not null default false;

-- Kept as a record after the shift is covered. undone_at is set when the caregiver could make it after all.
create table public.kappy_call_outs(
 id uuid primary key default gen_random_uuid(),
 shift_id uuid not null references public.kappy_calendar_entries(id) on delete cascade,
 team_id uuid not null references public.kappy_teams(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 note text not null default '' check(char_length(note)<=200),
 created_at timestamptz not null default now(),
 undone_at timestamptz);
create index kappy_call_outs_team on public.kappy_call_outs(team_id,created_at);
create unique index kappy_call_outs_once on public.kappy_call_outs(shift_id,user_id) where undone_at is null;
-- One row while Kappy is looking for someone. next_at is when it moves on if nobody has said yes.
create table public.kappy_cover_searches(
 shift_id uuid primary key references public.kappy_calendar_entries(id) on delete cascade,
 team_id uuid not null references public.kappy_teams(id) on delete cascade,
 stage text not null default 'backups' check(stage in ('backups','everyone','alerted')),
 next_at timestamptz not null);
create index kappy_cover_searches_team on public.kappy_cover_searches(team_id);
alter table public.kappy_call_outs enable row level security;
alter table public.kappy_cover_searches enable row level security;
revoke all on public.kappy_call_outs,public.kappy_cover_searches from anon,authenticated;
grant select on public.kappy_call_outs,public.kappy_cover_searches to authenticated;
-- The reason can be personal, so only the caregiver and the Care Steward see it.
create policy call_outs_read on public.kappy_call_outs for select to authenticated
 using(kappy_private.is_admin(team_id) or (user_id=(select auth.uid()) and kappy_private.is_member(team_id)));
create policy cover_searches_read on public.kappy_cover_searches for select to authenticated using(kappy_private.is_admin(team_id));

create function public.kappy_set_backup(p_team uuid,p_user uuid,p_backup boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kappy_private.is_admin(p_team) then raise exception 'Only the Care Steward can change this'; end if;
 update public.kappy_members set backup=p_backup where team_id=p_team and user_id=p_user and active and role<>'family';
 if not found then raise exception 'That person is not a caregiver on the team'; end if;
end $$;

create function kappy_private.tell_stewards(p_team uuid,p_title text,p_body text) returns void
language sql security definer set search_path='' as $$
 insert into public.kappy_notifications(team_id,recipient_id,kind,title,body)
 select p_team,m.user_id,'schedule_request',p_title,p_body from public.kappy_members m
 where m.team_id=p_team and m.active and m.role='admin' and m.user_id is distinct from auth.uid()
$$;
-- Asks people who have nothing else on then, and returns how many were newly asked. A Care Steward is asked only when
-- marked as a backup, because they hear about every step anyway.
create function kappy_private.ask_for_cover(p_shift uuid,p_backups_only boolean) returns integer
language plpgsql security definer set search_path='' as $$
declare s public.kappy_calendar_entries; n integer;
begin
 select * into s from public.kappy_calendar_entries where id=p_shift;
 with asked as (
  insert into public.kappy_shift_offers(shift_id,user_id,team_id)
  select s.id,m.user_id,s.team_id from public.kappy_members m
  where m.team_id=s.team_id and m.active and (m.backup or (not p_backups_only and m.role='caregiver')) and m.role<>'family'
   and m.user_id is distinct from s.assigned_to and not kappy_private.is_working(s.team_id,m.user_id,s.id)
   and not exists(select 1 from public.kappy_call_outs c where c.shift_id=s.id and c.user_id=m.user_id and c.undone_at is null)
   and not exists(select 1 from public.kappy_calendar_entries e where e.team_id=s.team_id and e.created_by=m.user_id and e.starts_at<s.ends_at and e.ends_at>s.starts_at
    and (e.kind='unavailable' or (e.kind='request' and e.status='approved')))
  on conflict do nothing returning user_id)
 insert into public.kappy_notifications(team_id,recipient_id,kind,title,body)
 select s.team_id,user_id,'schedule_request','Can you take a shift?','Open Calendar to answer.' from asked;
 get diagnostics n=row_count;
 return n;
end $$;
-- Moves a search on when its time is up or everyone asked has said no. Does nothing while someone's yes is waiting.
-- Each step waits 30 minutes when the shift starts within a day, otherwise 4 hours.
create function kappy_private.advance_cover(p_shift uuid,p_now timestamptz) returns void
language plpgsql security definer set search_path='' as $$
declare s public.kappy_calendar_entries; c public.kappy_cover_searches; n integer:=0;
begin
 select * into s from public.kappy_calendar_entries where id=p_shift for update;
 select * into c from public.kappy_cover_searches where shift_id=p_shift for update;
 if c.shift_id is null then return; end if;
 if s.status<>'approved' or s.starts_at<=p_now then delete from public.kappy_cover_searches where shift_id=p_shift;return; end if;
 if c.stage='alerted' or exists(select 1 from public.kappy_shift_offers where shift_id=p_shift and answer='yes')
  or (p_now<c.next_at and exists(select 1 from public.kappy_shift_offers where shift_id=p_shift and answer='waiting')) then return; end if;
 if c.stage='backups' then n:=kappy_private.ask_for_cover(p_shift,false); end if;
 update public.kappy_cover_searches set stage=case when n>0 then 'everyone' else 'alerted' end,
  next_at=p_now+case when s.starts_at-p_now<=interval '1 day' then interval '30 minutes' else interval '4 hours' end where shift_id=p_shift;
 if n=0 then perform kappy_private.tell_stewards(s.team_id,'Nobody can take a shift yet','Open Calendar to decide.'); end if;
end $$;
create function kappy_private.start_cover(p_shift uuid,p_now timestamptz) returns void
language plpgsql security definer set search_path='' as $$
declare s public.kappy_calendar_entries; n integer;
begin
 select * into s from public.kappy_calendar_entries where id=p_shift for update;
 insert into public.kappy_cover_searches(shift_id,team_id,next_at) values(s.id,s.team_id,p_now)
  on conflict(shift_id) do update set stage='backups',next_at=p_now;
 n:=kappy_private.ask_for_cover(p_shift,true);
 if n=0 then perform kappy_private.advance_cover(p_shift,p_now);
 else update public.kappy_cover_searches set next_at=p_now+case when s.starts_at-p_now<=interval '1 day' then interval '30 minutes' else interval '4 hours' end where shift_id=p_shift; end if;
end $$;
create function kappy_private.advance_all_covers(p_now timestamptz default now()) returns void
language plpgsql security definer set search_path='' as $$
declare v_shift uuid;
begin
 for v_shift in select c.shift_id from public.kappy_cover_searches c join public.kappy_teams t on t.id=c.team_id join public.kappy_calendar_entries e on e.id=c.shift_id
  where t.deleted_at is null and ((c.stage<>'alerted' and c.next_at<=p_now) or e.starts_at<=p_now) order by e.starts_at loop
  perform kappy_private.advance_cover(v_shift,p_now);
 end loop;
end $$;

-- The caregiver can't work a shift. It opens right away and the search for cover starts.
create function public.kappy_call_out(p_shift uuid,p_note text default '') returns void
language plpgsql security definer set search_path='' as $$
declare s public.kappy_calendar_entries; v_name text;
begin
 select * into s from public.kappy_calendar_entries where id=p_shift and kind='shift';
 if s.id is null or not kappy_private.is_member(s.team_id) then raise exception 'This is not your shift'; end if;
 perform 1 from public.kappy_teams where id=s.team_id for update;
 select * into s from public.kappy_calendar_entries where id=p_shift for update;
 if s.assigned_to is distinct from auth.uid() then raise exception 'This is not your shift'; end if;
 if s.status<>'approved' or s.starts_at<=now() then raise exception 'This shift has already started. Call your Care Steward.'; end if;
 update public.kappy_calendar_entries set assigned_to=null where id=s.id;
 insert into public.kappy_call_outs(shift_id,team_id,user_id,note) values(s.id,s.team_id,auth.uid(),trim(coalesce(p_note,'')))
  on conflict(shift_id,user_id) where undone_at is null do update set note=excluded.note,created_at=now();
 select display_name into v_name from public.kappy_member_directory(s.team_id) where user_id=auth.uid();
 perform kappy_private.tell_stewards(s.team_id,v_name||' can''t make a shift','Kappy is asking who can take it. Open Calendar to see.');
 perform kappy_private.start_cover(s.id,now());
end $$;
-- Takes a call-out back, as long as nobody else has been given the shift.
create function public.kappy_undo_call_out(p_shift uuid) returns void
language plpgsql security definer set search_path='' as $$
declare s public.kappy_calendar_entries; v_name text;
begin
 select * into s from public.kappy_calendar_entries where id=p_shift;
 if s.id is null or not kappy_private.is_member(s.team_id) then raise exception 'This shift is no longer open'; end if;
 perform 1 from public.kappy_teams where id=s.team_id for update;
 select * into s from public.kappy_calendar_entries where id=p_shift for update;
 if s.assigned_to is not null or s.status<>'approved' or s.starts_at<=now()
  or not exists(select 1 from public.kappy_call_outs c where c.shift_id=p_shift and c.user_id=auth.uid() and c.undone_at is null) then raise exception 'This shift is no longer open'; end if;
 if kappy_private.is_working(s.team_id,auth.uid(),s.id) then raise exception 'You are already working then'; end if;
 update public.kappy_call_outs set undone_at=now() where shift_id=p_shift and user_id=auth.uid() and undone_at is null;
 update public.kappy_calendar_entries set assigned_to=auth.uid() where id=p_shift;
 select display_name into v_name from public.kappy_member_directory(s.team_id) where user_id=auth.uid();
 perform kappy_private.tell_stewards(s.team_id,v_name||' can make a shift after all','Nothing more to do.');
end $$;
-- The Care Steward starts the same search for an open shift.
create function public.kappy_find_cover(p_shift uuid) returns void
language plpgsql security definer set search_path='' as $$
declare s public.kappy_calendar_entries;
begin
 select * into s from public.kappy_calendar_entries where id=p_shift and kind='shift' for update;
 if s.id is null or not kappy_private.is_admin(s.team_id) then raise exception 'Only the Care Steward can ask'; end if;
 if s.status<>'approved' or s.starts_at<=now() or s.assigned_to is not null then raise exception 'This shift is no longer open'; end if;
 perform kappy_private.start_cover(s.id,now());
end $$;

-- As in 20261228200000, and it also ends the search.
create or replace function kappy_private.close_shift_offers(p_shift uuid,p_chosen uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 insert into public.kappy_notifications(team_id,recipient_id,kind,title,body)
 select team_id,user_id,'schedule_decision','A shift you said yes to is no longer open','Thank you for offering.' from public.kappy_shift_offers
 where shift_id=p_shift and answer='yes' and user_id is distinct from p_chosen;
 delete from public.kappy_shift_offers where shift_id=p_shift;
 delete from public.kappy_cover_searches where shift_id=p_shift;
end $$;
-- As in 20261228200000, but a no moves a running search on instead of reporting that everyone said no.
create or replace function public.kappy_answer_offer(p_shift uuid,p_yes boolean) returns void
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
 elsif exists(select 1 from public.kappy_cover_searches where shift_id=p_shift and stage<>'alerted') then
  perform kappy_private.advance_cover(p_shift,now());return;
 elsif not exists(select 1 from public.kappy_shift_offers where shift_id=p_shift and answer<>'no') then
  v_title:='Everyone asked said no to a shift';
 else return; end if;
 perform kappy_private.tell_stewards(s.team_id,v_title,'Open Calendar to decide.');
end $$;

-- As in 20261228210000, with their own fixed wording for call-outs and for a shift nobody can take. Still no names or reasons.
create or replace function public.kappy_claim_email(p_notification uuid,p_key text) returns jsonb language plpgsql security definer set search_path='' as $$
declare n public.kappy_notifications; v_to text; v_subject text; v_line text;
begin
 if not exists(select 1 from vault.decrypted_secrets where name='kappy_email_key' and sha256(convert_to(decrypted_secret,'UTF8'))=sha256(convert_to(p_key,'UTF8'))) then
  raise exception 'Unauthorized' using errcode='42501';
 end if;
 select * into n from public.kappy_notifications where id=p_notification and read_at is null and kind in ('schedule_request','schedule_decision');
 if not found then return null; end if;
 select nullif(trim(u.email),'') into v_to from public.kappy_members m join auth.users u on u.id=m.user_id
  left join public.kappy_chat_preferences p on p.team_id=m.team_id and p.user_id=m.user_id
  where m.team_id=n.team_id and m.user_id=n.recipient_id and m.active and coalesce(p.email_enabled,true);
 if v_to is null then return null; end if;
 if n.title='Can you take a shift?' then v_subject:='Can you take a shift?';v_line:='Your team has an open shift. Open Kappy to see it and answer yes or no.';
 elsif n.title='Nobody can take a shift yet' then v_subject:='A shift still needs someone';v_line:='Kappy asked the team and nobody has said yes yet. Open Kappy to decide what to do.';
 elsif n.kind='schedule_request' and n.title like '% can''t make a shift' then v_subject:='Someone can''t make a shift';v_line:='Kappy is asking who can take it. Open Kappy to see how it is going.';
 elsif n.kind='schedule_request' then v_subject:='The schedule needs your attention';v_line:='Something on the schedule is waiting for you. Open Kappy to see it.';
 else v_subject:='Your schedule has an update';v_line:='Open Kappy to see what changed.';
 end if;
 -- several notices in a row make one email; Kappy itself still lists them all
 perform pg_advisory_xact_lock(hashtextextended('kappy_email:'||n.recipient_id,0));
 if exists(select 1 from kappy_private.email_log where recipient_id=n.recipient_id and subject=v_subject and state<>'failed' and created_at>now()-interval '10 minutes') then return null; end if;
 insert into kappy_private.email_log(notification_id,recipient_id,subject) values(n.id,n.recipient_id,v_subject) on conflict do nothing;
 if not found then return null; end if;
 return jsonb_build_object('to',v_to,'subject',v_subject,'line',v_line);
end $$;

revoke all on function kappy_private.tell_stewards(uuid,text,text),kappy_private.ask_for_cover(uuid,boolean),kappy_private.advance_cover(uuid,timestamptz),
 kappy_private.start_cover(uuid,timestamptz),kappy_private.advance_all_covers(timestamptz) from public,anon,authenticated;
revoke all on function public.kappy_set_backup(uuid,uuid,boolean),public.kappy_call_out(uuid,text),public.kappy_undo_call_out(uuid),public.kappy_find_cover(uuid) from public,anon;
grant execute on function public.kappy_set_backup(uuid,uuid,boolean),public.kappy_call_out(uuid,text),public.kappy_undo_call_out(uuid),public.kappy_find_cover(uuid) to authenticated;
do $$ begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.schedule('kappy-find-cover','*/5 * * * *','select kappy_private.advance_all_covers()');
 end if;
end $$;
commit;
