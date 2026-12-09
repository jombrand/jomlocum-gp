-- Topics v3 (D-29, owner 7 Dec 2026): Locum & Vacancies feed (mirrors), Suppliers promos (admin-approved),
-- topic discovery (legacy topics), pinned-message ids. Portable: runs locally (tests) and on Supabase.
create table if not exists listing_mirrors (               -- extra copies of a card (📰 Locum & Vacancies feed); edited with the card
  listing_id  uuid not null references listings(id) on delete cascade,
  thread_id   bigint not null,
  message_id  bigint not null,
  primary key (listing_id, thread_id)
);

create sequence if not exists ref_s;
create table if not exists promos (                        -- 🛍 Suppliers New Catalog & Promos: admin approval before posting
  id            uuid primary key default gen_random_uuid(),
  ref           text unique not null default fn_fmt_ref('S', nextval('ref_s')),
  poster_id     uuid references profiles(id) on delete set null,
  text          text check (length(text) <= 4096),
  photo_file_id text,
  status        text not null default 'pending' check (status in ('pending','approved','rejected','removed')),
  flags         text[] not null default '{}',
  tg_message_id bigint,
  created_at    timestamptz not null default now(),
  decided_at    timestamptz,
  decided_by    bigint
);
create index if not exists promos_status on promos(status);

create table if not exists tg_topic_seen (                 -- topic names learnt from traffic (Bot API cannot list topics)
  thread_id bigint primary key,
  name      text not null,
  seen_at   timestamptz not null default now()
);

alter table listing_mirrors enable row level security;
alter table promos          enable row level security;
alter table tg_topic_seen   enable row level security;

-- PDPA s.43A / s.30: promos in export; erasure removes promo text
create or replace function fn_export_profile(p_id uuid) returns jsonb language sql stable as $$
  select jsonb_build_object(
    'profile', (select to_jsonb(p) - 'strikes' from profiles p where id = p_id),
    'roles', (select coalesce(jsonb_agg(r),'[]') from profile_roles r where profile_id = p_id),
    'consents', (select coalesce(jsonb_agg(c order by c.created_at),'[]') from consent_log c where profile_id = p_id),
    'listings', (select coalesce(jsonb_agg(l - 'raw_text'),'[]') from (select to_jsonb(l) l from listings l where poster_id = p_id) x),
    'applications', (select coalesce(jsonb_agg(a),'[]') from applications a where applicant_id = p_id),
    'saved_searches', (select coalesce(jsonb_agg(s),'[]') from saved_searches s where profile_id = p_id),
    'reviews_given', (select coalesce(jsonb_agg(r),'[]') from reviews r where rater_id = p_id),
    'promos', (select coalesce(jsonb_agg(pr),'[]') from promos pr where poster_id = p_id),
    'exported_at', now())
$$;

create or replace function trg_promo_erase() returns trigger language plpgsql as $$
begin
  if new.erased_at is not null and old.erased_at is null then
    update promos set text = null, photo_file_id = null, status = case when status = 'pending' then 'removed' else status end where poster_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists t_promo_erase on profiles;
create trigger t_promo_erase after update of erased_at on profiles for each row execute function trg_promo_erase();
