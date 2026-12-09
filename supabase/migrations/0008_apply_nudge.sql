-- D-35: group nudge when the poster can't be DMed about an application (max 1 per 12 h per listing)
alter table listings add column if not exists applicant_nudged_at timestamptz;
