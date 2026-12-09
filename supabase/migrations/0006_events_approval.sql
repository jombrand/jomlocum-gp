-- D-33: 📅 Medical Events is open; member posts go through the same admin approval as 🛍 promos.
alter table promos add column if not exists topic text not null default 'promos' check (topic in ('promos', 'events'));
