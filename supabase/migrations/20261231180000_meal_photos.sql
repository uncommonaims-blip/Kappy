-- Apply this before publishing the app version that uses it.
-- A meal can carry a photo from before eating and one from after. The pictures are private to the care team.
-- The entry only holds the pictures' paths, so removing or restoring a meal carries its photos along.
begin;

do $$ begin
 if to_regprocedure('kappy_private.can_fix_entry(uuid,uuid,timestamptz)') is null then raise exception 'Run 20261231080000_correct_care_entries.sql first'; end if;
end $$;

alter table public.kappy_activity_events
  add column photo_before text,
  add column photo_after text,
  add constraint kappy_activity_photos_on_meals check((photo_before is null and photo_after is null) or activity_key='meal');
-- No insert or update rights on the new columns: photos are only set through kappy_set_meal_photo.
create index kappy_activity_photo_before on public.kappy_activity_events(photo_before) where photo_before is not null;
create index kappy_activity_photo_after on public.kappy_activity_events(photo_after) where photo_after is not null;

-- The app shrinks each picture to roughly 100 to 200 KB; 1 MB is the hard limit. Paths are team/person/random.jpg.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('kappy-meal-photos','kappy-meal-photos',false,1048576,array['image/jpeg'])
on conflict(id) do update set public=false,file_size_limit=1048576,allowed_mime_types=array['image/jpeg'];

-- Who may look: the team while the meal shows the photo, the person who took it, and the Care Steward.
create function kappy_private.can_see_meal_photo(p_name text) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare v_team uuid;
begin
 if p_name !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$' then return false; end if;
 v_team:=split_part(p_name,'/',1)::uuid;
 return kappy_private.is_member(v_team) and (split_part(p_name,'/',2)=auth.uid()::text or kappy_private.is_admin(v_team)
  or exists(select 1 from public.kappy_activity_events e where e.team_id=v_team and (e.photo_before=p_name or e.photo_after=p_name)));
end $$;
create function kappy_private.can_add_meal_photo(p_name text) returns boolean
language plpgsql stable security definer set search_path='' as $$
begin
 if p_name !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$' then return false; end if;
 return split_part(p_name,'/',2)=auth.uid()::text and kappy_private.is_member(split_part(p_name,'/',1)::uuid);
end $$;
-- An upload that never reached a meal may be cleaned up by the person who made it. Anything a meal or its history names stays.
create function kappy_private.can_drop_meal_photo(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
 select kappy_private.can_add_meal_photo(p_name)
  and not exists(select 1 from public.kappy_activity_events e where e.photo_before=p_name or e.photo_after=p_name)
  and not exists(select 1 from kappy_private.care_entry_history h where h.team_id::text=split_part(p_name,'/',1) and p_name in (h.before->>'photo_before',h.before->>'photo_after'));
$$;
revoke all on function kappy_private.can_see_meal_photo(text),kappy_private.can_add_meal_photo(text),kappy_private.can_drop_meal_photo(text) from public,anon;
grant execute on function kappy_private.can_see_meal_photo(text),kappy_private.can_add_meal_photo(text),kappy_private.can_drop_meal_photo(text) to authenticated;

create policy kappy_meal_photo_add on storage.objects for insert to authenticated
  with check(bucket_id='kappy-meal-photos' and kappy_private.can_add_meal_photo(name));
create policy kappy_meal_photo_see on storage.objects for select to authenticated
  using(bucket_id='kappy-meal-photos' and kappy_private.can_see_meal_photo(name));
create policy kappy_meal_photo_drop on storage.objects for delete to authenticated
  using(bucket_id='kappy-meal-photos' and kappy_private.can_drop_meal_photo(name));

-- Sets, replaces or (with no path) takes off one photo. Anyone on the team may fill an empty place for a day, so whoever
-- is there when the meal ends can finish the record. Changing a photo follows the rule for correcting entries, and is kept.
create function public.kappy_set_meal_photo(p_id uuid,p_when text,p_path text) returns void
language plpgsql security definer set search_path='' as $$
declare v public.kappy_activity_events; v_old text; v_fix boolean;
begin
 if p_when is null or p_when not in ('before','after') then raise exception 'Choose before or after'; end if;
 select * into v from public.kappy_activity_events where id=p_id for update;
 if v.id is null or not kappy_private.is_member(v.team_id) then raise exception 'This meal is no longer here'; end if;
 if v.activity_key<>'meal' then raise exception 'Photos can only be added to meals'; end if;
 v_old:=case p_when when 'before' then v.photo_before else v.photo_after end;
 if v_old is not distinct from p_path then return; end if;
 v_fix:=kappy_private.can_fix_entry(v.team_id,v.author_id,v.created_at);
 if not v_fix and (v_old is not null or v.created_at<now()-interval '24 hours') then raise exception 'You cannot change the photos of this meal'; end if;
 if p_path is not null and not (kappy_private.can_add_meal_photo(p_path) and split_part(p_path,'/',1)=v.team_id::text
   and exists(select 1 from storage.objects o where o.bucket_id='kappy-meal-photos' and o.name=p_path)) then raise exception 'The photo did not arrive'; end if;
 if v_old is not null then
  insert into kappy_private.care_entry_history(team_id,kind,entry_id,author_id,action,actor,before) values(v.team_id,'activity',v.id,v.author_id,'corrected',auth.uid(),to_jsonb(v));
 end if;
 update public.kappy_activity_events set
  photo_before=case when p_when='before' then p_path else photo_before end,
  photo_after=case when p_when='after' then p_path else photo_after end,
  corrected_at=case when v_old is null then corrected_at else now() end,
  corrected_by=case when v_old is null then corrected_by else auth.uid() end
 where id=v.id;
end $$;
revoke all on function public.kappy_set_meal_photo(uuid,text,text) from public,anon;
grant execute on function public.kappy_set_meal_photo(uuid,text,text) to authenticated;

commit;
