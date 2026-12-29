-- Billing emails, each with the week as a PDF:
--   summary     Monday morning, for administrators who ask for it in My Hours.
--   approved    for the team's financial manager, once a week is approved.
--   unreviewed  for the financial manager, when nobody approved the week in time. It never marks the week as approved.
--   caregivers  a week's hours, total pay and care notes, for the whole care team. Off until a Care Steward turns it on.
--   guardian    a one-page status update, for one address.
--   reminder    for every Care Steward (administrator), an hour before that happens.
-- Needs 20261229030000_care_details_and_ranges.sql (already live) and 20261228210000_email_alerts.sql, and uses its kappy_email_url and kappy_email_key secrets: without them nothing is sent.
begin;
do $$ begin
 if exists(select 1 from pg_available_extensions where name='pg_cron') then create extension if not exists pg_cron; end if;
end $$;
alter table public.kappy_chat_preferences add column weekly_billing_email boolean not null default false,
 add column weekly_update_email boolean not null default true;

-- Where a team's billing goes. The address can be someone who has no Kappy account.
create table public.kappy_billing_settings(
 team_id uuid primary key references public.kappy_teams(id) on delete cascade,
 finance_email text check(finance_email ~ '^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$' and length(finance_email)<=254),
 guardian_email text check(guardian_email ~ '^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$' and length(guardian_email)<=254),
 caregiver_updates boolean not null default false,
 wait_days integer not null default 1 check(wait_days between 1 and 5), -- days after Monday, at 9 AM Eastern
 changed_at timestamptz not null default now()
);
alter table public.kappy_billing_settings enable row level security;
revoke all on public.kappy_billing_settings from anon,authenticated;
grant select,insert(team_id,finance_email,guardian_email,caregiver_updates,wait_days),update(team_id,finance_email,guardian_email,caregiver_updates,wait_days) on public.kappy_billing_settings to authenticated;
create policy billing_settings_admin on public.kappy_billing_settings for all to authenticated using(kappy_private.is_admin(team_id)) with check(kappy_private.is_admin(team_id));
create function kappy_private.stamp_billing_settings() returns trigger language plpgsql set search_path='' as $$ begin new.changed_at:=now(); return new; end $$;
revoke all on function kappy_private.stamp_billing_settings() from public,anon,authenticated;
create trigger stamp_billing_settings before insert or update on public.kappy_billing_settings for each row execute function kappy_private.stamp_billing_settings();

create table kappy_private.billing_email_log(
 team_id uuid not null references public.kappy_teams(id) on delete cascade,
 kind text not null check(kind in ('summary','reminder','unreviewed','approved','caregivers','guardian')),
 recipient text not null,
 period_end timestamptz not null,
 state text not null default 'sending' check(state in ('sending','sent','failed','unsure')),
 attempts integer not null default 1,
 updated_at timestamptz not null default now(),
 primary key(team_id,kind,recipient,period_end)
);
alter table kappy_private.billing_email_log enable row level security;
revoke all on kappy_private.billing_email_log from public,anon,authenticated;

-- Weeks end at midnight Sunday, Eastern. A missed Monday is caught up later in the week.
create function kappy_private.due_billing_emails(p_now timestamptz) returns table(team_id uuid,kind text,email text,period_start timestamptz,period_end timestamptz,deadline timestamptz)
language sql stable security definer set search_path='' as $$
 with w as (
  select p_now at time zone 'America/New_York' as clock,date_trunc('week',p_now at time zone 'America/New_York') as monday
 ), admins as (
  select m.team_id,m.user_id,lower(trim(u.email)) as email from public.kappy_members m join auth.users u on u.id=m.user_id
  where m.active and m.role='admin' and nullif(trim(u.email),'') is not null
 ), settings as (
  -- A wait that was already over when the settings were saved does not count, so saving never sends a week by surprise.
  select f.*,w.clock,w.monday,w.monday+f.wait_days*interval '1 day'+interval '9 hours' as deadline
  from public.kappy_billing_settings f cross join w
 ), finance as (
  select s.*,lower(trim(s.finance_email)) as email from settings s where s.finance_email is not null
 ), updates as (
  -- A week with no shifts and nothing recorded has nothing to tell.
  select s.* from settings s where s.clock>=s.deadline and s.changed_at<s.deadline at time zone 'America/New_York'
   and (exists(select 1 from public.kappy_calendar_entries c where c.team_id=s.team_id and c.kind='shift' and c.status='approved'
      and c.starts_at<s.monday at time zone 'America/New_York' and c.ends_at>(s.monday-interval '7 days') at time zone 'America/New_York')
    or exists(select 1 from public.kappy_activity_events v where v.team_id=s.team_id and v.occurred_at>=(s.monday-interval '7 days') at time zone 'America/New_York' and v.occurred_at<s.monday at time zone 'America/New_York'))
 ), waiting as (
  select f.* from finance f where f.changed_at<f.deadline at time zone 'America/New_York'
   and not exists(select 1 from public.kappy_billing_statements s where s.team_id=f.team_id and s.period_end=f.monday at time zone 'America/New_York')
   and (exists(select 1 from public.kappy_calendar_entries c where c.team_id=f.team_id and c.kind='shift' and c.status='approved'
      and c.starts_at<f.monday at time zone 'America/New_York' and c.ends_at>(f.monday-interval '7 days') at time zone 'America/New_York')
    or exists(select 1 from public.kappy_expenses e where e.team_id=f.team_id and e.spent_on>=(f.monday-interval '7 days')::date and e.spent_on<f.monday::date)
    or exists(select 1 from public.kappy_work_entries x where x.team_id=f.team_id and x.category<>'coverage' and x.status<>'declined' and x.work_date>=(f.monday-interval '7 days')::date and x.work_date<f.monday::date))
 ), due as (
  select a.team_id,'summary' as kind,a.email,w.monday,f.deadline from w cross join admins a
   left join waiting f on f.team_id=a.team_id
   join public.kappy_chat_preferences p on p.team_id=a.team_id and p.user_id=a.user_id
   where p.weekly_billing_email and w.clock>=w.monday+interval '7 hours'
  union all
  select f.team_id,'reminder',a.email,f.monday,f.deadline from waiting f join admins a on a.team_id=f.team_id
   where f.clock>=f.deadline-interval '1 hour' and f.clock<f.deadline
  union all
  select f.team_id,'unreviewed',f.email,f.monday,f.deadline from waiting f where f.clock>=f.deadline
  union all
  select x.team_id,'guardian',lower(trim(x.guardian_email)),x.monday,null from updates x where x.guardian_email is not null
  union all
  -- Family members are not on the care team, so they are left out here.
  select x.team_id,'caregivers',lower(trim(u.email)),x.monday,null from updates x join public.kappy_members m on m.team_id=x.team_id and m.active and m.role in ('caregiver','admin')
   join auth.users u on u.id=m.user_id left join public.kappy_chat_preferences p on p.team_id=m.team_id and p.user_id=m.user_id
   where x.caregiver_updates and coalesce(p.weekly_update_email,true) and nullif(trim(u.email),'') is not null
  union all
  select f.team_id,'approved',f.email,s.period_end at time zone 'America/New_York',null from finance f
   join public.kappy_billing_statements s on s.team_id=f.team_id and s.approved_at>=f.changed_at and s.approved_at>p_now-interval '7 days'
 )
 select d.team_id,d.kind,d.email,(d.monday-interval '7 days') at time zone 'America/New_York',d.monday at time zone 'America/New_York',d.deadline at time zone 'America/New_York'
 from due d join public.kappy_teams t on t.id=d.team_id and t.deleted_at is null
  left join kappy_private.billing_email_log l on l.team_id=d.team_id and l.kind=d.kind and l.recipient=d.email and l.period_end=d.monday at time zone 'America/New_York'
 where l.state is null or (l.attempts<6 and (l.state='failed' or (l.state='sending' and l.updated_at<p_now-interval '30 minutes')))
$$;

create function kappy_private.claim_billing_emails(p_now timestamptz) returns jsonb language plpgsql security definer set search_path='' as $$
declare d record; v_jobs jsonb:='[]'; v_from date; v_to date;
begin
 -- One sender at a time, so nobody gets the same week twice.
 perform pg_advisory_xact_lock(hashtextextended('kappy_billing_email',0));
 for d in select * from kappy_private.due_billing_emails(p_now) loop
  insert into kappy_private.billing_email_log(team_id,kind,recipient,period_end,updated_at) values(d.team_id,d.kind,d.email,d.period_end,p_now)
   on conflict(team_id,kind,recipient,period_end) do update set state='sending',attempts=billing_email_log.attempts+1,updated_at=p_now;
  v_from:=(d.period_start at time zone 'America/New_York')::date;v_to:=(d.period_end at time zone 'America/New_York')::date;
  v_jobs:=v_jobs||jsonb_build_array(jsonb_build_object(
   'team_id',d.team_id,'kind',d.kind,'to',d.email,'deadline',d.deadline,
   'replaces',d.kind='approved' and exists(select 1 from kappy_private.billing_email_log l where l.team_id=d.team_id and l.kind='unreviewed' and l.recipient=d.email and l.period_end=d.period_end and l.state in ('sent','unsure')),
   'start',d.period_start,'end',d.period_end,
   'team',(select name from public.kappy_teams where id=d.team_id),
   'names',(select jsonb_object_agg(m.user_id,left(coalesce(nullif(trim(u.raw_user_meta_data->>'kappy_display_name'),''),nullif(trim(u.raw_user_meta_data->>'full_name'),''),'Caregiver '||left(m.user_id::text,8)),100))
     from public.kappy_members m join auth.users u on u.id=m.user_id where m.team_id=d.team_id),
   'snapshot',(select snapshot from public.kappy_billing_statements s where s.team_id=d.team_id and s.period_end=d.period_end),
   'approved_at',(select approved_at from public.kappy_billing_statements s where s.team_id=d.team_id and s.period_end=d.period_end),
   'shifts',(select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'assigned_to',c.assigned_to,'starts_at',c.starts_at,'ends_at',c.ends_at) order by c.starts_at,c.id),'[]')
     from public.kappy_calendar_entries c where c.team_id=d.team_id and c.kind='shift' and c.status='approved' and c.starts_at<d.period_end and c.ends_at>d.period_start),
   'reported',(select coalesce(jsonb_agg(jsonb_build_object('shift_id',a.shift_id,'actual_start',a.actual_start,'actual_end',a.actual_end,'reason',a.reason,'status',a.status)),'[]')
     from public.kappy_shift_amendments a join public.kappy_calendar_entries c on c.id=a.shift_id where a.team_id=d.team_id and c.starts_at<d.period_end and c.ends_at>d.period_start),
   'rates',(select coalesce(jsonb_agg(jsonb_build_object('user_id',r.user_id,'rate',r.rate)),'[]') from public.kappy_billing_rates r where r.team_id=d.team_id),
   'expenses',(select coalesce(jsonb_agg(jsonb_build_object('worker_id',e.worker_id,'spent_on',e.spent_on,'description',e.description,'amount',e.amount) order by e.spent_on,e.created_at),'[]')
     from public.kappy_expenses e where e.team_id=d.team_id and e.spent_on>=v_from and e.spent_on<v_to),
   'extraWork',(select coalesce(jsonb_agg(jsonb_build_object('worker_id',x.worker_id,'work_date',x.work_date,'category',x.category,'hours',x.hours,'hourly_rate',x.hourly_rate,'notes',x.notes,'status',x.status) order by x.work_date,x.created_at),'[]')
     from public.kappy_work_entries x where x.team_id=d.team_id and x.category<>'coverage' and x.work_date>=v_from and x.work_date<v_to),
   'checks',(select coalesce(jsonb_agg(jsonb_build_object('worker_id',k.worker_id,'number',k.check_number,'amount',k.amount,'written',k.written_on,'received',k.received_at) order by k.written_on,k.created_at),'[]')
     from public.kappy_payments k where k.team_id=d.team_id and k.week_start=v_from))
   -- Care details go only into the two documents that show them.
   ||case when d.kind in ('caregivers','guardian') then jsonb_build_object(
   'coming',(select coalesce(jsonb_agg(jsonb_build_object('start',c.starts_at,'end',c.ends_at,'worker_id',c.assigned_to) order by c.starts_at,c.id),'[]')
     from public.kappy_calendar_entries c where c.team_id=d.team_id and c.kind='shift' and c.status='approved' and c.ends_at>p_now
      and c.starts_at>=d.period_end and c.starts_at<(v_to+7)::timestamp at time zone 'America/New_York'),
   'events',(select coalesce(jsonb_agg(jsonb_build_object('key',v.activity_key,'label',v.activity_label,'at',v.occurred_at,'amount',v.amount,'details',v.details,'author_id',v.author_id) order by v.occurred_at),'[]')
     from public.kappy_activity_events v where v.team_id=d.team_id and v.occurred_at>=d.period_start and v.occurred_at<d.period_end)) else '{}'::jsonb end);
 end loop;
 return v_jobs;
end $$;

create function public.kappy_claim_billing_emails(p_key text) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from vault.decrypted_secrets where name='kappy_email_key' and sha256(convert_to(decrypted_secret,'UTF8'))=sha256(convert_to(p_key,'UTF8'))) then
  raise exception 'Unauthorized' using errcode='42501';
 end if;
 return kappy_private.claim_billing_emails(now());
end $$;
-- p_sent is null when Gmail stopped answering partway, so the email may have gone out. Only a clear failure is tried again.
create function public.kappy_finish_billing_email(p_team uuid,p_kind text,p_to text,p_end timestamptz,p_sent boolean) returns void language sql security definer set search_path='' as $$
 update kappy_private.billing_email_log set state=case when p_sent then 'sent' when p_sent is null then 'unsure' else 'failed' end,updated_at=now()
  where team_id=p_team and kind=p_kind and recipient=p_to and period_end=p_end and state='sending' $$;

-- Runs every hour, but calls the sender only when an email is due.
create function kappy_private.ask_for_billing_emails(p_now timestamptz default now()) returns void language plpgsql security definer set search_path='' as $$
declare v_url text; v_key text;
begin
 select decrypted_secret into v_url from vault.decrypted_secrets where name='kappy_email_url';
 select decrypted_secret into v_key from vault.decrypted_secrets where name='kappy_email_key';
 if v_url is not null and v_key is not null and exists(select 1 from kappy_private.due_billing_emails(p_now)) then
  perform net.http_post(url:=v_url,body:=jsonb_build_object('weekly',true),headers:=jsonb_build_object('Content-Type','application/json','x-kappy-key',v_key),timeout_milliseconds:=60000);
 end if;
end $$;
revoke all on function kappy_private.due_billing_emails(timestamptz),kappy_private.claim_billing_emails(timestamptz),kappy_private.ask_for_billing_emails(timestamptz),
 public.kappy_claim_billing_emails(text),public.kappy_finish_billing_email(uuid,text,text,timestamptz,boolean) from public,anon,authenticated;
grant execute on function public.kappy_claim_billing_emails(text),public.kappy_finish_billing_email(uuid,text,text,timestamptz,boolean) to service_role;
do $$ begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.schedule('kappy-weekly-billing','0 * * * *','select kappy_private.ask_for_billing_emails()');
 end if;
end $$;
commit;
