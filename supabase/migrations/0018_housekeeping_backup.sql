-- D-51: housekeeping (weekly) + monthly JSON backup to a private Storage bucket (free tier has no backups).
create or replace function fn_housekeeping() returns jsonb language plpgsql security definer set search_path = public as $$
declare m int;
begin
  delete from moderation_log where created_at < now() - interval '90 days'; get diagnostics m = row_count;   -- PDPA minimisation
  return jsonb_build_object('moderation_log', m);
end $$;
revoke execute on function fn_housekeeping() from public;

-- Supabase-only part (pg_cron / storage). Skipped when those schemas are absent (local tests).
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('jl-housekeeping', '30 18 * * 0', $j$
      select fn_housekeeping();
      delete from cron.job_run_details where end_time < now() - interval '30 days';
    $j$);                                                                     -- Sun 02:30 MYT
    perform cron.schedule('jl-backup', '0 18 1 * *', $j$select fn_call_cron('backup')$j$);   -- 1st of month 02:00 MYT
  end if;
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public) values ('backups', 'backups', false) on conflict (id) do nothing;
  end if;
end $$;
