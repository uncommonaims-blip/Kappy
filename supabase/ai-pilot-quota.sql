create table if not exists public.kappy_ai_pilot_quota (period bigint primary key, attempts integer not null check(attempts between 1 and 20));
alter table public.kappy_ai_pilot_quota enable row level security;
revoke all on public.kappy_ai_pilot_quota from public, anon, authenticated;
grant select,insert,update on public.kappy_ai_pilot_quota to service_role;
create or replace function public.kappy_reserve_ai_pilot() returns boolean language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 insert into public.kappy_ai_pilot_quota(period,attempts) values(floor(extract(epoch from now())/2592000)::bigint,1)
 on conflict(period) do update set attempts=kappy_ai_pilot_quota.attempts+1 where kappy_ai_pilot_quota.attempts<20 returning attempts into n;
 return n is not null;
end; $$;
revoke all on function public.kappy_reserve_ai_pilot() from public,anon,authenticated;
grant execute on function public.kappy_reserve_ai_pilot() to service_role;