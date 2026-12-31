-- Apply this before publishing the app version that uses it.
-- 1. A saved food and drink report for each month. 2. Meal photos can be cleared after about a month, once that month's
-- report is saved. Clearing is OFF for every team until its Care Steward turns it on; it cannot be undone.
-- The written meal entries always stay. Calendar days follow Eastern time, like the weekly emails.
begin;

do $$ begin
 if to_regprocedure('kappy_private.can_drop_meal_photo(text)') is null then raise exception 'Run 20261231180000_meal_photos.sql first'; end if;
end $$;

create table kappy_private.food_month_reports(
  team_id uuid not null references public.kappy_teams(id) on delete cascade,
  month date not null check(extract(day from month)=1),
  saved_at timestamptz not null default now(),
  report jsonb not null,
  primary key(team_id,month)
);
create table kappy_private.photo_cleanup(
  team_id uuid primary key references public.kappy_teams(id) on delete cascade,
  enabled_by uuid not null,
  enabled_at timestamptz not null default now()
);
alter table kappy_private.food_month_reports enable row level security;
alter table kappy_private.photo_cleanup enable row level security;
revoke all on kappy_private.food_month_reports,kappy_private.photo_cleanup from public,anon,authenticated;

create function kappy_private.month_of(p_at timestamptz) returns date language sql immutable set search_path='' as $$ select date_trunc('month',p_at at time zone 'America/New_York')::date $$;

-- Only what caregivers recorded: how many meals, how much of each was eaten, cups of water and notes. No calories or nutrients.
create function kappy_private.build_food_month(p_team uuid,p_month date) returns jsonb
language sql stable security definer set search_path='' as $$
 with e as (
  select activity_key k,occurred_at at,amount,extract(day from occurred_at at time zone 'America/New_York')::int d,
   case when split_part(details,' · ',1) in ('A little','Half','Most','All') then split_part(details,' · ',1) end eaten,details
  from public.kappy_activity_events where team_id=p_team and activity_key in ('meal','water')
   and occurred_at>=(p_month::timestamp at time zone 'America/New_York') and occurred_at<((p_month+interval '1 month') at time zone 'America/New_York')
 ), days as (
  select d,count(*) filter(where k='meal') meals,count(*) filter(where k='water') drinks,coalesce(sum(amount) filter(where k='water'),0) cups,count(*) filter(where k='water' and amount is null) unknown from e group by d
 )
 select jsonb_build_object('month',p_month,
  'meals',(select count(*) from e where k='meal'),
  'eaten',(select coalesce(jsonb_object_agg(coalesce(eaten,'Not noted'),n),'{}') from (select eaten,count(*) n from e where k='meal' group by eaten) x),
  'days',(select coalesce(jsonb_agg(jsonb_build_object('d',d,'meals',meals,'drinks',drinks,'cups',cups,'unknown',unknown) order by d),'[]') from days),
  'notes',(select coalesce(jsonb_agg(jsonb_build_object('at',at,'eaten',eaten,'note',note) order by at),'[]') from (select at,eaten,trim(case when eaten is null then details else substr(details,length(eaten)+4) end) note from e where k='meal') x where note<>''));
$$;

-- A month is saved on the 8th, after everyone's 7 days to correct it, and refreshed for a few weeks in case the Care Steward corrects more.
create function kappy_private.save_food_months(p_now timestamptz default now()) returns void
language plpgsql security definer set search_path='' as $$
begin
 insert into kappy_private.food_month_reports(team_id,month,saved_at,report)
 select x.team_id,x.month,p_now,kappy_private.build_food_month(x.team_id,x.month)
 from (select distinct e.team_id,kappy_private.month_of(e.occurred_at) as month from public.kappy_activity_events e join public.kappy_teams t on t.id=e.team_id and t.deleted_at is null where e.activity_key in ('meal','water')) x
 left join kappy_private.food_month_reports r on r.team_id=x.team_id and r.month=x.month
 where ((x.month+interval '1 month 7 days') at time zone 'America/New_York')<=p_now
  and (r.team_id is null or ((x.month+interval '1 month 45 days') at time zone 'America/New_York')>p_now)
 on conflict(team_id,month) do update set report=excluded.report,saved_at=excluded.saved_at where food_month_reports.report is distinct from excluded.report;
end $$;

-- What the screen shows: the saved report, or the month so far.
create function public.kappy_food_month(p_team uuid,p_month date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_month date:=date_trunc('month',p_month)::date; r kappy_private.food_month_reports;
begin
 if not kappy_private.is_member(p_team) then raise exception 'You are not on this team'; end if;
 select * into r from kappy_private.food_month_reports where team_id=p_team and month=v_month;
 return coalesce(r.report,kappy_private.build_food_month(p_team,v_month))||jsonb_build_object('saved_at',r.saved_at,'clearing',exists(select 1 from kappy_private.photo_cleanup c where c.team_id=p_team));
end $$;

create function public.kappy_set_photo_clearing(p_team uuid,p_on boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not kappy_private.is_admin(p_team) then raise exception 'Only the Care Steward can change this'; end if;
 if p_on then insert into kappy_private.photo_cleanup(team_id,enabled_by) values(p_team,auth.uid()) on conflict do nothing;
 else delete from kappy_private.photo_cleanup where team_id=p_team; end if;
end $$;

-- A photo may go only when all of this holds: the team turned clearing on; the photo is over 31 days old; every meal that
-- shows it belongs to a month whose report is saved; and no removed meal that could still be restored needs it.
create function kappy_private.photos_to_clear(p_now timestamptz default now()) returns setof text
language sql stable security definer set search_path='' as $$
 select o.name from storage.objects o join kappy_private.photo_cleanup c on c.team_id::text=split_part(o.name,'/',1)
  join public.kappy_teams t on t.id=c.team_id and t.deleted_at is null
 where o.bucket_id='kappy-meal-photos' and o.created_at<p_now-interval '31 days'
  and not exists(select 1 from public.kappy_activity_events e where o.name in (e.photo_before,e.photo_after)
   and (e.occurred_at>p_now-interval '31 days' or not exists(select 1 from kappy_private.food_month_reports r where r.team_id=e.team_id and r.month=kappy_private.month_of(e.occurred_at))))
  and not exists(select 1 from kappy_private.care_entry_history h where h.team_id=c.team_id and h.at>p_now-interval '14 days' and o.name in (h.before->>'photo_before',h.before->>'photo_after'))
 order by o.created_at limit 200;
$$;

-- For the kappy-photo-cleanup function, which deletes the files; Supabase does not allow deleting them from here.
create function kappy_private.check_call_key(p_key text) returns void language plpgsql stable security definer set search_path='' as $$
begin
 if p_key is null or not exists(select 1 from vault.decrypted_secrets where name='kappy_email_key' and sha256(convert_to(decrypted_secret,'UTF8'))=sha256(convert_to(p_key,'UTF8'))) then raise exception 'Unauthorized' using errcode='42501'; end if;
end $$;
create function public.kappy_photos_to_clear(p_key text) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform kappy_private.check_call_key(p_key);
 return (select coalesce(jsonb_agg(p),'[]') from kappy_private.photos_to_clear() p);
end $$;
-- Takes the paths of files that are gone off their meals. Safe to run again after a failure partway.
create function public.kappy_photos_cleared(p_key text) returns void language plpgsql security definer set search_path='' as $$
begin
 perform kappy_private.check_call_key(p_key);
 update public.kappy_activity_events e set
  photo_before=case when exists(select 1 from storage.objects o where o.bucket_id='kappy-meal-photos' and o.name=e.photo_before) then e.photo_before end,
  photo_after=case when exists(select 1 from storage.objects o where o.bucket_id='kappy-meal-photos' and o.name=e.photo_after) then e.photo_after end
 where e.team_id in (select team_id from kappy_private.photo_cleanup) and e.occurred_at<now()-interval '31 days'
  and ((e.photo_before is not null and not exists(select 1 from storage.objects o where o.bucket_id='kappy-meal-photos' and o.name=e.photo_before))
   or (e.photo_after is not null and not exists(select 1 from storage.objects o where o.bucket_id='kappy-meal-photos' and o.name=e.photo_after)));
end $$;

-- Every night: save reports first, then ask for clearing only if something is due.
create function kappy_private.nightly_food_work() returns void language plpgsql security definer set search_path='' as $$
declare v_url text; v_key text;
begin
 perform kappy_private.save_food_months();
 if not exists(select 1 from kappy_private.photos_to_clear()) then return; end if;
 select regexp_replace(decrypted_secret,'kappy-email/?$','kappy-photo-cleanup') into v_url from vault.decrypted_secrets where name='kappy_email_url' and decrypted_secret ~ 'kappy-email/?$';
 select decrypted_secret into v_key from vault.decrypted_secrets where name='kappy_email_key';
 if v_url is not null and v_key is not null then
  perform net.http_post(url:=v_url,body:='{}'::jsonb,headers:=jsonb_build_object('Content-Type','application/json','x-kappy-key',v_key),timeout_milliseconds:=60000);
 end if;
end $$;

revoke all on function kappy_private.month_of(timestamptz),kappy_private.build_food_month(uuid,date),kappy_private.save_food_months(timestamptz),kappy_private.photos_to_clear(timestamptz),kappy_private.check_call_key(text),kappy_private.nightly_food_work(),
 public.kappy_food_month(uuid,date),public.kappy_set_photo_clearing(uuid,boolean),public.kappy_photos_to_clear(text),public.kappy_photos_cleared(text) from public,anon,authenticated;
grant execute on function public.kappy_food_month(uuid,date),public.kappy_set_photo_clearing(uuid,boolean) to authenticated;
grant execute on function public.kappy_photos_to_clear(text),public.kappy_photos_cleared(text) to service_role;
do $$ begin
 if exists(select 1 from pg_extension where extname='pg_cron') then perform cron.schedule('kappy-food-months','30 8 * * *','select kappy_private.nightly_food_work()'); end if;
end $$;
commit;
