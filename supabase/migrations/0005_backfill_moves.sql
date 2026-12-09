-- D-32: one-off move of backfilled group posts (ids only, no message text / PII).
--   forward = bot forwards the original into its topic (keeps sender + contact), then deletes the original
--   delete  = expired listing or a repeat post: delete only
create table if not exists backfill_actions (
  msg_id     bigint primary key,
  action     text not null check (action in ('forward', 'delete')),
  topic      text check (topic in ('doctor', 'ca', 'hiring', 'locums')),
  done_at    timestamptz,
  new_msg_id bigint,
  error      text,
  check ((action = 'forward') = (topic is not null))
);
alter table backfill_actions enable row level security;
