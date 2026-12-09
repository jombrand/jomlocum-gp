-- D-41: convert the 317 forwarded backfill listings (D-32) into standard cards (owner chose option A, 7 Dec).
-- One row per original message; text is the member's own public post (redacted on the card: phones/links stripped).
create table if not exists backfill_cards (
  msg_id      bigint primary key,
  topic       text not null check (topic in ('doctor','ca','hiring','locums')),
  sender_tg   bigint not null,
  sender_name text,
  body        text not null,
  posted_at   timestamptz,
  done_at     timestamptz,
  result      text,            -- published | dup | reject:<code> | review | incomplete | error
  ref         text
);
alter table backfill_cards enable row level security;
