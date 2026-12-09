-- D-34: join-request expiry moves to the cron function (members.ts expireJoins), which also declines the request in
-- Telegram; the SQL-only expiry left requests pending in Telegram forever.
create or replace function fn_expire_listings() returns int language plpgsql as $$
declare n int;
begin
  update listings set status = 'expired' where status = 'open' and expires_at < now();
  get diagnostics n = row_count;
  delete from listings where status = 'draft' and created_at < now() - interval '48 hours';  -- PDPA: no stale raw text
  delete from bot_state where updated_at < now() - interval '7 days';
  return n;
end $$;
