-- A Monday morning email with last week's billing as a PDF, for administrators who ask for it in My Hours.
-- Needs 20261228210000_email_alerts.sql, and uses its kappy_email_url and kappy_email_key secrets: without them nothing is sent.
begin;
do $$ begin
 if exists(select 1 from pg_available_extensions where name='pg_cron') then create extension if not exists pg_cron; end if;
end $$;
alter table public.kappy_chat_preferences add column weekly_billing_email boolean not null default false;

create table kappy_private.billing_email_log(
 team_id uuid not null references public.kappy_teams(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 period_end timestamptz not null,
 state text not null default 'sending' check(state in ('sending','sent','failed','unsure')),
 attempts integer not null default 1,
 updated_at timestamptz not null default now(),
 primary key(team_id,user_id,period_end)
);
alter table kappy_private.billing_email_log enable row level security;
revoke all on kappy_private.billing_email_log from public,anon,authenticated;

-- Who still needs the last finished week, from 7 AM Eastern on Monday. A week missed on Monday is caught up later.
create function kappy_private.due_billing_emails(p_now timestamptz) returns table(team_id uuid,user_id uuid,email text,period_start timestamptz,period_end timestamptz)
language sql stable security definer set search_path='' as $$
 with w as (select date_trunc('week',p_now at time zone 'America/New_York') as monday)
 select m.team_id,m.user_id,trim(u.email),(w.monday-interval '7 days') at time zone 'America/New_York',w.monday at time zone 'America/New_York'
 from w cross join public.kappy_members m join public.kappy_teams t on t.id=m.team_id join auth.users u on u.id=m.user_id
  join public.kappy_chat_preferences p on p.team_id=m.team_id and p.user_id=m.user_id
  left join kappy_private.billing_email_log l on l.team_id=m.team_id and l.user_id=m.user_id and l.period_end=w.monday at time zone 'America/New_York'
 where p_now at time zone 'America/New_York'>=w.monday+interval '7 hours' and p.weekly_billing_email
  and m.active and m.role='admin' and t.deleted_at is null and nullif(trim(u.email),'') is not null
  and (l.state is null or (l.attempts<6 and (l.state='failed' or (l.state='sending' and l.updated_at<p_now-interval '30 minutes'))))
$$;

create function kappy_private.claim_billing_emails(p_now timestamptz) returns jsonb language plpgsql security definer set search_path='' as $$
declare d record; v_jobs jsonb:='[]'; v_from date; v_to date;
begin
 -- One sender at a time, so nobody gets the same week twice.
 perform pg_advisory_xact_lock(hashtextextended('kappy_billing_email',0));
 for d in select * from kappy_private.due_billing_emails(p_now) loop
  insert into kappy_private.billing_email_log(team_id,user_id,period_end,updated_at) values(d.team_id,d.user_id,d.period_end,p_now)
   on conflict(team_id,user_id,period_end) do update set state='sending',attempts=billing_email_log.attempts+1,updated_at=p_now;
  v_from:=(d.period_start at time zone 'America/New_York')::date;v_to:=(d.period_end at time zone 'America/New_York')::date;
  v_jobs:=v_jobs||jsonb_build_object(
   'team_id',d.team_id,'user_id',d.user_id,'to',d.email,'start',d.period_start,'end',d.period_end,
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
     from public.kappy_payments k where k.team_id=d.team_id and k.week_start=v_from));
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
create function public.kappy_finish_billing_email(p_team uuid,p_user uuid,p_end timestamptz,p_sent boolean) returns void language sql security definer set search_path='' as $$
 update kappy_private.billing_email_log set state=case when p_sent then 'sent' when p_sent is null then 'unsure' else 'failed' end,updated_at=now()
  where team_id=p_team and user_id=p_user and period_end=p_end and state='sending' $$;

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
 public.kappy_claim_billing_emails(text),public.kappy_finish_billing_email(uuid,uuid,timestamptz,boolean) from public,anon,authenticated;
grant execute on function public.kappy_claim_billing_emails(text),public.kappy_finish_billing_email(uuid,uuid,timestamptz,boolean) to service_role;
do $$ begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.schedule('kappy-weekly-billing','0 * * * *','select kappy_private.ask_for_billing_emails()');
 end if;
end $$;
commit;
