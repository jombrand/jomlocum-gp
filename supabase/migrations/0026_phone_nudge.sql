-- Port of dental phone nudge (owner 27 Dec): a phone is required to apply (D-45). One gentle nudge per 7 days, when a doctor / MA / CA without a number browses jobs.
alter table profiles add column if not exists phone_nudge_at timestamptz;
