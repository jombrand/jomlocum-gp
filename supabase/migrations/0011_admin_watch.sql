-- Owner 8 Dec: anything waiting on an admin, or a member stuck mid-flow, for > 15 min → DM admins once per item.
create table if not exists admin_watch (
  kind        text not null,          -- join | listing | promo | event | verification | stuck | cron
  item        text not null,          -- id/ref (+ step/time for stuck so a new stall alerts again)
  notified_at timestamptz not null default now(),
  primary key (kind, item)
);
alter table admin_watch enable row level security;
