-- Supabase only (pg_cron + pg_net). Not applied in local tests.
-- Before running: store secrets in Vault (Dashboard → Project Settings → Vault, or SQL):
--   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/cron', 'cron_url');
--   select vault.create_secret('<same value as CRON_SECRET function secret>', 'cron_secret');
create extension if not exists pg_cron;
create extension if not exists pg_net;

create or replace function fn_call_cron(job text) returns bigint language sql security definer set search_path = public, extensions, vault as $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'cron_url') || '?job=' || job,
    headers := jsonb_build_object('content-type', 'application/json',
                                  'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 60000)
$$;
revoke execute on function fn_call_cron(text) from public;

select cron.schedule('jl-tick',  '*/15 * * * *', $$select fn_call_cron('tick')$$);   -- expiry, card sync, alerts, cleanup, review prompts
select cron.schedule('jl-daily', '0 17 * * *',  $$select fn_call_cron('daily')$$);  -- 01:00 MYT: APC expiry, events calendar
