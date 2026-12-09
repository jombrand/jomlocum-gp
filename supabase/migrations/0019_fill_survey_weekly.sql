-- D-52: locum fill check + post-date survey, group nudge rate limit, weekly digest/stats job.
alter table listings add column if not exists fill_check_at  timestamptz;   -- "still need a locum?" asked (open, date close)
alter table listings add column if not exists fill_survey_at timestamptz;   -- "did you find a locum?" asked (dates passed)
alter table listings add column if not exists fill_source    text check (fill_source in ('jomlocum','outside','none'));
alter table listings add column if not exists fill_note      text;          -- poster's free-text "what would have helped"
alter table listings add column if not exists fill_answered_at timestamptz;

create table if not exists group_nudges (tg_user_id bigint primary key, nudged_at timestamptz not null default now());
alter table group_nudges enable row level security;

do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.schedule('jl-weekly', '0 1 * * 1', $j$select fn_call_cron('weekly')$j$);   -- Mon 09:00 MYT: digest, admin stats, resume stuck
  end if;
end $$;
