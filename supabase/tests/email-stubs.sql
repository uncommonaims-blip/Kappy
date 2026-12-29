-- Stand-ins for Supabase's Vault and pg_net, so the rules can be tested without sending anything.
create schema vault;create table vault.decrypted_secrets(name text primary key,decrypted_secret text);
create schema net;create table net.calls(url text,body jsonb,headers jsonb);
create function net.http_post(url text,body jsonb default '{}',params jsonb default '{}',headers jsonb default '{}',timeout_milliseconds integer default 5000) returns bigint language plpgsql as $$
begin if url='broken' then raise exception 'no network'; end if; insert into net.calls values(url,body,headers); return 1; end $$;
