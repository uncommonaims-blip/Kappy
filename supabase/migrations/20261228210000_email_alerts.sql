-- Email alerts for shift notices. Nothing is sent until two Vault secrets exist:
--   kappy_email_url  the address of the kappy-email function
--   kappy_email_key  a random value that proves a call came from this database. Make it here so nobody has to see it:
--     select vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'kappy_email_key');
-- Deleting either secret turns email off again.
do $$ begin
 if exists(select 1 from pg_available_extensions where name='pg_net') then create extension if not exists pg_net; end if;
end $$;
alter table public.kappy_chat_preferences add column email_enabled boolean not null default true;

create table kappy_private.email_log(
 notification_id uuid primary key references public.kappy_notifications(id) on delete cascade,
 recipient_id uuid not null references auth.users(id) on delete cascade,
 subject text not null,
 state text not null default 'sending' check(state in ('sending','sent','failed')),
 created_at timestamptz not null default now()
);
create index email_log_recent on kappy_private.email_log(recipient_id,created_at desc);
alter table kappy_private.email_log enable row level security;
revoke all on kappy_private.email_log from public,anon,authenticated;

-- Hands only the notice's id to the sender. A problem with email never undoes the shift change itself.
create function kappy_private.email_notice() returns trigger language plpgsql security definer set search_path='' as $$
declare v_url text; v_key text;
begin
 select decrypted_secret into v_url from vault.decrypted_secrets where name='kappy_email_url';
 select decrypted_secret into v_key from vault.decrypted_secrets where name='kappy_email_key';
 if v_url is not null and v_key is not null then
  perform net.http_post(url:=v_url,body:=jsonb_build_object('id',new.id),headers:=jsonb_build_object('Content-Type','application/json','x-kappy-key',v_key));
 end if;
 return new;
exception when others then
 raise warning 'Email alert skipped: %',sqlerrm;
 return new;
end $$;
revoke all on function kappy_private.email_notice() from public,anon,authenticated;
create trigger email_notice after insert on public.kappy_notifications for each row
 when (new.kind in ('schedule_request','schedule_decision')) execute function kappy_private.email_notice();

-- Gives the sender one address and fixed wording, once per notice. Notice titles and bodies can hold names or
-- reasons for time off, so they are never passed on.
create function public.kappy_claim_email(p_notification uuid,p_key text) returns jsonb language plpgsql security definer set search_path='' as $$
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
create function public.kappy_finish_email(p_notification uuid,p_sent boolean) returns void language sql security definer set search_path='' as $$
 update kappy_private.email_log set state=case when p_sent then 'sent' else 'failed' end where notification_id=p_notification and state='sending' $$;
revoke all on function public.kappy_claim_email(uuid,text),public.kappy_finish_email(uuid,boolean) from public,anon,authenticated;
grant execute on function public.kappy_claim_email(uuid,text),public.kappy_finish_email(uuid,boolean) to service_role;
