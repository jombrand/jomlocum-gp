-- JomLocum / @MYGROUP_PLACEHOLDER · schema v2.0 (rebuilt from HANDOVER v1 + owner brief 6 Dec 2026)
-- Rules: money = bigint sen; percent = numeric(5,2); RLS on, zero anon/authenticated policies;
-- public reads only via public_listings / public_events; country_code on every geo/actor row.
-- Business rules live here (triggers + functions) so bot, api and cron share one source of truth.

begin;

create extension if not exists pgcrypto;

-- ───────────────────────── enums ─────────────────────────
create type user_role       as enum ('doctor','ca','ma','clinic','supplier');
create type segment         as enum ('medical_student','houseman','gp','specialist','locum_ca','locum_ma',
                                     'clinic_provider','clinic_manager','supplier','event_organiser');
create type verif_status    as enum ('unverified','pending','verified','rejected','expired');
create type listing_kind    as enum ('locum_vacancy','permanent','available');      -- refs V / P / A
create type role_needed     as enum ('doctor','ca','ma');
create type listing_status  as enum ('draft','pending_review','open','filled','expired','cancelled','rejected');
create type rate_unit       as enum ('hour','day','session','month','percent');
create type day_part        as enum ('morning','afternoon','evening','full_day','custom');
create type app_status      as enum ('applied','shortlisted','accepted','declined','withdrawn','completed','no_show');
create type consent_purpose as enum ('platform_use','marketing','third_party_sharing');
create type lang            as enum ('en','ms');      -- privacy-notice versions only (UI is English)
create type event_status    as enum ('pending_review','approved','rejected','cancelled');
create type org_kind        as enum ('clinic','supplier');
create type source_channel  as enum ('telegram','web','admin');
create type join_status     as enum ('pending','challenged','approved','declined','expired');

-- ───────────────────────── geo ─────────────────────────
create table countries (
  code   char(2) primary key,
  name   text not null,
  active boolean not null default false
);
insert into countries values ('MY','Malaysia',true),('SG','Singapore',false),
                             ('ID','Indonesia',false),('BN','Brunei',false);

create table regions (
  id           serial primary key,
  country_code char(2) not null references countries(code),
  level        smallint not null check (level in (1,2)),          -- 1 state/FT, 2 district
  parent_id    int references regions(id),
  name         text not null,
  slug         text not null,
  unique nulls not distinct (country_code, level, parent_id, slug),
  check ((level = 1 and parent_id is null) or (level = 2 and parent_id is not null))
);
create index on regions(parent_id);

-- ───────────────────────── people & orgs ─────────────────────────
create table profiles (
  id                  uuid primary key default gen_random_uuid(),
  country_code        char(2) not null default 'MY' references countries(code),
  tg_user_id          bigint unique,
  tg_username         text,
  tg_started_bot      boolean not null default false,     -- bot may DM only if true
  display_name        text,                                -- public-safe ("Dr Lim")
  full_name           text,                                -- private
  phone               text,                                -- private; shared only on accepted application
  email               text,                                -- private
  role                user_role,
  segment             segment,
  home_region_id      int references regions(id),
  specialty           text,
  years_experience    smallint check (years_experience between 0 and 60),
  bio                 text check (length(bio) <= 600),
  mdc_reg_no          text,                                -- Malaysian Medical Council full reg
  apc_no              text,                                -- Annual Practising Certificate (Medical Act 1971 s.?)
  apc_expiry          date,
  ca_cert_no         text,
  workplace           text check (length(workplace) <= 120),   -- current workplace (private)
  details_submitted_at timestamptz,                          -- web access gate (fn_submit_details)
  verification_status verif_status not null default 'unverified',
  rating_avg          numeric(3,2),
  rating_count        int not null default 0,
  strikes             smallint not null default 0,
  banned_at           timestamptz,
  onboarded_at        timestamptz,
  erased_at           timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (segment is null or role is not null),
  check (
    segment is null or
    (role = 'doctor'  and segment in ('medical_student','houseman','gp','specialist')) or
    (role = 'ca'      and segment = 'locum_ca') or
    (role = 'ma'      and segment = 'locum_ma') or
    (role = 'clinic'   and segment in ('clinic_provider','clinic_manager')) or
    (role = 'supplier' and segment in ('supplier','event_organiser'))
  )
);

-- multi-role (D-28): e.g. doctor + clinic owner. profiles.role = primary role (doctor > ca > clinic > supplier).
create table profile_roles (
  profile_id       uuid not null references profiles(id) on delete cascade,
  role             user_role not null,
  years_experience smallint not null check (years_experience between 0 and 60),
  primary key (profile_id, role)
);
create or replace function fn_has_role(p_id uuid, r user_role) returns boolean language sql stable as $$
  select exists (select 1 from profiles where id = p_id and role = r)
      or exists (select 1 from profile_roles where profile_id = p_id and role = r)
$$;

create table orgs (
  id                  uuid primary key default gen_random_uuid(),
  country_code        char(2) not null default 'MY' references countries(code),
  kind                org_kind not null,
  name                text not null,
  ssm_no              text,
  kkm_reg_no          text,                                -- Private Healthcare Facilities & Services Act 1998 (Act 586)
  supplier_category   text,                                -- equipment, consumables, software, lab, education, events …
  region_id           int references regions(id),
  address             text,
  phone               text,
  email               text,
  website             text,
  verification_status verif_status not null default 'unverified',
  rating_avg          numeric(3,2),
  rating_count        int not null default 0,
  created_by          uuid references profiles(id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create table org_members (
  org_id     uuid not null references orgs(id) on delete cascade,
  profile_id uuid not null references profiles(id) on delete cascade,
  is_owner   boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (org_id, profile_id)
);

-- ───────────────────────── PDPA ─────────────────────────
create table privacy_notices (
  version      text not null,
  lang         lang not null,
  sha256       text not null,
  url          text not null,
  effective_at timestamptz not null default now(),
  primary key (version, lang)
);

create table consent_log (                                 -- append-only (PDPA 2010 s.6, s.38)
  id             bigserial primary key,
  profile_id     uuid not null references profiles(id),
  purpose        consent_purpose not null,
  granted        boolean not null,
  notice_version text not null,
  channel        source_channel not null,
  basis          text not null default 'explicit' check (basis in ('explicit','conduct')),  -- conduct = posted after pinned notice (PDP Regs 2013 reg.3: any recordable form)
  created_at     timestamptz not null default now()
);
create index on consent_log(profile_id, purpose, created_at desc);

create table verifications (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid references profiles(id) on delete cascade,
  org_id      uuid references orgs(id) on delete cascade,
  kind        text not null check (kind in ('apc','mdc','ca_cert','kkm_reg','ssm')),
  number      text not null,
  expiry      date,
  doc_path    text,                                         -- storage: verif/<uuid> (private bucket)
  status      verif_status not null default 'pending',
  reviewer_id uuid references profiles(id),
  notes       text,
  created_at  timestamptz not null default now(),
  decided_at  timestamptz,
  check (profile_id is not null or org_id is not null)
);

-- ───────────────────────── listings ─────────────────────────
create sequence ref_v; create sequence ref_p; create sequence ref_a; create sequence ref_e;

create or replace function fn_fmt_ref(prefix text, n bigint) returns text language sql immutable as $$
  select prefix || case when n < 10000 then lpad(n::text, 4, '0') else n::text end
$$;

create table listings (
  id               uuid primary key default gen_random_uuid(),
  ref              text unique,
  country_code     char(2) not null default 'MY' references countries(code),
  kind             listing_kind not null,
  role_needed      role_needed not null,
  specialty        text,
  poster_id        uuid not null references profiles(id),
  clinic_org_id    uuid references orgs(id),
  clinic_name      text,
  contact_name     text,
  state_id         int references regions(id),
  district_id      int references regions(id),
  area             text,
  rate_amount_sen  bigint check (rate_amount_sen > 0),
  rate_unit        rate_unit,
  rate_percent     numeric(5,2) check (rate_percent > 0 and rate_percent <= 100),
  rate_note        text,                                    -- "whichever higher", "+ commission" …
  requirements     text check (length(requirements) <= 500),
  notes            text check (length(notes) <= 800),
  status           listing_status not null default 'draft',
  missing_fields   text[] not null default '{}',
  source           source_channel not null,
  raw_text         text,                                    -- private; never exposed publicly
  rejection_code   text check (rejection_code ~ '^R([1-9]|10)$'),
  tg_thread_id     bigint,
  tg_message_id    bigint,
  card_synced_at   timestamptz,                             -- null ⇒ card needs (re)render (F5)
  posted_at        timestamptz,
  expires_at       timestamptz,
  filled_at        timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  -- D-2: a number is mandatory once live; amount never policed.
  constraint rate_present check (
    status in ('draft','rejected','cancelled') or rate_amount_sen is not null or rate_percent is not null),
  constraint rate_unit_present check (rate_amount_sen is null or rate_unit is not null),
  constraint place_present check (status in ('draft','rejected','cancelled') or state_id is not null)
);
create index on listings(status, kind, role_needed, state_id, district_id);
create index on listings(poster_id);
create index on listings(card_synced_at) where tg_message_id is not null and card_synced_at is null;

create table listing_slots (
  id         bigserial primary key,
  listing_id uuid not null references listings(id) on delete cascade,
  slot_date  date not null,
  part       day_part not null default 'custom',
  start_time time,
  end_time   time,
  unique (listing_id, slot_date, start_time)
);
create index on listing_slots(slot_date);

create table applications (
  id           uuid primary key default gen_random_uuid(),
  listing_id   uuid not null references listings(id) on delete cascade,
  applicant_id uuid not null references profiles(id),
  status       app_status not null default 'applied',
  message      text check (length(message) <= 500),
  created_at   timestamptz not null default now(),
  decided_at   timestamptz,
  review_prompted_at timestamptz,
  unique (listing_id, applicant_id)
);

create table reviews (
  id             uuid primary key default gen_random_uuid(),
  application_id uuid not null references applications(id) on delete cascade,
  rater_id       uuid not null references profiles(id),
  ratee_profile_id uuid references profiles(id),
  ratee_org_id   uuid references orgs(id),
  stars          smallint not null check (stars between 1 and 5),
  comment        text check (length(comment) <= 500),
  comment_status text not null default 'pending' check (comment_status in ('pending','approved','hidden')),
  created_at     timestamptz not null default now(),
  unique (application_id, rater_id),
  check (ratee_profile_id is not null or ratee_org_id is not null)
);

-- ───────────────────────── alerts ─────────────────────────
create table saved_searches (
  id            uuid primary key default gen_random_uuid(),
  profile_id    uuid not null references profiles(id) on delete cascade,
  role_needed   role_needed not null,
  kinds         listing_kind[] not null default '{locum_vacancy,permanent}',
  state_ids     int[] not null default '{}',               -- empty = anywhere in MY
  district_ids  int[] not null default '{}',               -- empty = whole state(s)
  min_rate_sen  bigint,                                    -- poster's amount untouched; this is the seeker's own filter
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);

create table alert_deliveries (
  id              bigserial primary key,
  profile_id      uuid not null references profiles(id) on delete cascade,
  listing_id      uuid not null references listings(id) on delete cascade,
  saved_search_id uuid references saved_searches(id) on delete set null,
  status          text not null default 'queued' check (status in ('queued','sent','skipped','failed')),
  created_at      timestamptz not null default now(),
  sent_at         timestamptz,
  unique (profile_id, listing_id)
);
create index on alert_deliveries(status, created_at);

-- ───────────────────────── events calendar ─────────────────────────
create table events (
  id             uuid primary key default gen_random_uuid(),
  ref            text unique,
  country_code   char(2) not null default 'MY' references countries(code),
  title          text not null check (length(title) <= 140),
  organiser_name text not null,
  organiser_org_id uuid references orgs(id),
  submitted_by   uuid not null references profiles(id),
  starts_at      timestamptz not null,
  ends_at        timestamptz,
  is_online      boolean not null default false,
  venue          text,
  state_id       int references regions(id),
  url            text,
  fee_sen        bigint check (fee_sen >= 0),              -- 0 = free
  cpd_points     numeric(5,2),
  description    text check (length(description) <= 800),
  status         event_status not null default 'pending_review',
  tg_thread_id   bigint,
  tg_message_id  bigint,
  card_synced_at timestamptz,
  created_at     timestamptz not null default now(),
  check (ends_at is null or ends_at >= starts_at)
);

-- ───────────────────────── telegram ops ─────────────────────────
create table tg_topics (                                   -- written by scripts/setup_telegram.ts
  key       text primary key,                              -- intake|hiring_post (member-open) · doctor|ca|locums|hiring|events|rules (bot-only)
  chat_id   bigint not null,
  thread_id bigint not null,
  name      text not null
);

create table join_requests (
  id          bigserial primary key,
  chat_id     bigint not null,
  tg_user_id  bigint not null,
  user_chat_id bigint,
  status      join_status not null default 'pending',
  score       smallint not null default 0,
  reasons     text[] not null default '{}',
  answer      text,                                        -- chosen role / captcha
  created_at  timestamptz not null default now(),
  decided_at  timestamptz
);
create index on join_requests(tg_user_id, status);

create table tg_cleanup (                                  -- bot replies in topics auto-deleted by cron
  chat_id      bigint not null,
  message_id   bigint not null,
  delete_after timestamptz not null,
  primary key (chat_id, message_id)
);

create table app_kv (                                      -- e.g. calendar pinned message id
  key   text primary key,
  value jsonb not null
);

create table banned_tg_users (
  tg_user_id bigint primary key,
  reason     text not null,
  created_at timestamptz not null default now()
);

create table bot_state (                                   -- per-user conversation step (stateless edge fn)
  tg_user_id bigint primary key,
  step       text not null,
  data       jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

-- ───────────────────────── moderation, risk, audit ─────────────────────────
create table moderation_log (
  id             bigserial primary key,
  subject_type   text not null check (subject_type in ('listing','event','message','join','review')),
  subject_id     text,
  tg_user_id     bigint,
  input_sha256   text not null,
  redacted_text  text,                                     -- phones/emails/names stripped
  prefilter_hits text[] not null default '{}',
  model          text,
  decision       text not null check (decision in ('approve','reject','review','error')),
  rejection_code text check (rejection_code ~ '^R([1-9]|10)$'),
  confidence     numeric(4,3),
  flags          text[] not null default '{}',
  extracted      jsonb,
  dry_run        boolean not null default false,
  latency_ms     int,
  created_at     timestamptz not null default now()
);

create table risk_flags (                                  -- internal only (Defamation Act 1957)
  id            uuid primary key default gen_random_uuid(),
  subject_profile_id uuid references profiles(id),
  subject_org_id uuid references orgs(id),
  reporter_id   uuid references profiles(id),
  category      text not null check (category in ('no_show','late_payment','misrepresentation','harassment','unlicensed','spam','other')),
  evidence      text not null,
  status        text not null default 'open' check (status in ('open','reply_requested','upheld','dismissed')),
  reply_text    text,
  created_at    timestamptz not null default now(),
  decided_at    timestamptz
);

create table audit_log (
  id         bigserial primary key,
  actor      text not null,                                -- profile uuid | 'system' | 'admin:<tgid>'
  action     text not null,
  entity     text not null,
  entity_id  text,
  data       jsonb,
  created_at timestamptz not null default now()
);

-- Phase 3 stub: B2B marketing orders (suppliers/event organisers). MYR sen; SST + e-Invoice ready.
create table orders (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references orgs(id),
  product          text not null,                          -- boost, targeted_reach, event_feature …
  subtotal_sen     bigint not null check (subtotal_sen >= 0),
  sst_rate         numeric(5,2) not null default 8.00,      -- Service Tax Act 2018, digital/ads services
  sst_sen          bigint not null check (sst_sen >= 0),
  total_sen        bigint generated always as (subtotal_sen + sst_sen) stored,
  currency         char(3) not null default 'MYR',
  status           text not null default 'draft' check (status in ('draft','pending','paid','void','refunded')),
  gateway          text check (gateway in ('toyyibpay','billplz')),
  gateway_ref      text,
  buyer_tin        text,                                    -- LHDN e-Invoice
  buyer_brn        text,
  einvoice_uuid    text,
  einvoice_status  text,
  created_at       timestamptz not null default now(),
  paid_at          timestamptz
);

-- ───────────────────────── triggers ─────────────────────────
create or replace function trg_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger t_touch before update on profiles for each row execute function trg_touch();
create trigger t_touch before update on orgs     for each row execute function trg_touch();
create trigger t_touch before update on listings for each row execute function trg_touch();

-- consent_log append-only
create or replace function trg_append_only() returns trigger language plpgsql as $$
begin raise exception 'consent_log is append-only' using errcode = 'P0001'; end $$;
create trigger t_append_only before update or delete on consent_log
  for each row execute function trg_append_only();

-- refs + listing rules
create or replace function trg_listing_rules() returns trigger language plpgsql as $$
declare p profiles;
begin
  select * into p from profiles where id = new.poster_id;
  if p.banned_at is not null then raise exception 'Your account cannot post right now.' using errcode='P0001'; end if;
  if p.role = 'supplier' and not (fn_has_role(p.id,'clinic') or fn_has_role(p.id,'doctor') or fn_has_role(p.id,'ca') or fn_has_role(p.id,'ma')) then
    raise exception 'Supplier accounts cannot post job listings.' using errcode = 'P0001';
  end if;
  if new.kind in ('locum_vacancy','permanent') and p.role in ('doctor','ca','ma') and new.clinic_name is null and new.clinic_org_id is null then
    raise exception 'Please add the clinic name.' using errcode = 'P0001';
  end if;
  if new.kind = 'available' then
    if not fn_has_role(p.id, new.role_needed::text::user_role) then
      raise exception 'Only the professional can post their own availability.' using errcode = 'P0001';
    end if;
    if p.segment in ('medical_student','houseman') then   -- Medical Act 1971 (Act 50)
      raise exception 'Medical students and housemen cannot be offered as locum doctors.' using errcode = 'P0001';
    end if;
  end if;
  if new.ref is null then
    new.ref := case new.kind
      when 'locum_vacancy' then fn_fmt_ref('V', nextval('ref_v'))
      when 'permanent'     then fn_fmt_ref('P', nextval('ref_p'))
      else                      fn_fmt_ref('A', nextval('ref_a')) end;
  end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    new.card_synced_at := null;                            -- F5: card must be edited in place
    if new.status = 'filled' then new.filled_at := now(); end if;
  end if;
  return new;
end $$;
create trigger t_listing_rules before insert or update on listings
  for each row execute function trg_listing_rules();

-- available-post by doctor: APC must cover every slot date (Medical Act 1971)
create or replace function trg_slot_apc() returns trigger language plpgsql as $$
declare l listings; p profiles;
begin
  select * into l from listings where id = new.listing_id;
  if l.kind = 'available' and l.role_needed = 'doctor' then
    select * into p from profiles where id = l.poster_id;
    if p.apc_expiry is null or p.apc_expiry < new.slot_date then
      raise exception 'Your APC must be valid on %. Update your APC in your profile.', new.slot_date using errcode='P0001';
    end if;
  end if;
  return new;
end $$;
create trigger t_slot_apc before insert or update on listing_slots
  for each row execute function trg_slot_apc();

create or replace function trg_event_ref() returns trigger language plpgsql as $$
begin
  if new.ref is null then new.ref := fn_fmt_ref('E', nextval('ref_e')); end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status then new.card_synced_at := null; end if;
  return new;
end $$;
create trigger t_event_ref before insert or update on events for each row execute function trg_event_ref();

-- application eligibility
create or replace function trg_application_rules() returns trigger language plpgsql as $$
declare l listings; a profiles; last_day date;
begin
  if tg_op = 'UPDATE' then
    if new.status is distinct from old.status then new.decided_at := now(); end if;
    return new;
  end if;
  select * into l from listings where id = new.listing_id;
  select * into a from profiles where id = new.applicant_id;
  if l.status <> 'open' then raise exception 'This listing is no longer open.' using errcode='P0001'; end if;
  if l.poster_id = a.id then raise exception 'You cannot apply to your own listing.' using errcode='P0001'; end if;
  if a.banned_at is not null then raise exception 'Your account cannot apply right now.' using errcode='P0001'; end if;
  if l.kind = 'available' then
    if not fn_has_role(a.id, 'clinic') then raise exception 'Only clinics can contact available locums.' using errcode='P0001'; end if;
    return new;
  end if;
  if a.role is null or a.onboarded_at is null then
    raise exception 'Please complete your profile first.' using errcode='P0001'; end if;
  if l.role_needed = 'doctor' then
    if not fn_has_role(a.id, 'doctor') or a.segment in ('medical_student','houseman') then
      raise exception 'This job is for registered doctors only.' using errcode='P0001'; end if;
    select max(slot_date) into last_day from listing_slots where listing_id = l.id;
    if a.apc_expiry is null or a.apc_expiry < coalesce(last_day, current_date) then
      raise exception 'Please add a valid APC (expiry date) to your profile before applying.' using errcode='P0001'; end if;
  elsif l.role_needed = 'ma' and not fn_has_role(a.id, 'ma') then
    raise exception 'This job is for medical assistants only.' using errcode='P0001';
  elsif l.role_needed = 'ca' and not fn_has_role(a.id, 'ca') then
    raise exception 'This job is for clinic assistants only.' using errcode='P0001';
  end if;
  return new;
end $$;
create trigger t_application_rules before insert or update on applications
  for each row execute function trg_application_rules();

-- reviews only after accepted/completed; recompute aggregates
create or replace function trg_review_rules() returns trigger language plpgsql as $$
declare ap applications; l listings;
begin
  select * into ap from applications where id = new.application_id;
  if ap.status not in ('accepted','completed') then
    raise exception 'You can review only after the job was accepted.' using errcode='P0001'; end if;
  select * into l from listings where id = ap.listing_id;
  if new.rater_id not in (ap.applicant_id, l.poster_id) then
    raise exception 'Only the two parties can review.' using errcode='P0001'; end if;
  if new.rater_id = ap.applicant_id then           -- locum rates the clinic/poster
    new.ratee_profile_id := l.poster_id; new.ratee_org_id := l.clinic_org_id;
  else
    new.ratee_profile_id := ap.applicant_id; new.ratee_org_id := null;
  end if;
  return new;
end $$;
create trigger t_review_rules before insert on reviews for each row execute function trg_review_rules();

create or replace function trg_review_agg() returns trigger language plpgsql as $$
begin
  update profiles p set rating_count = s.n, rating_avg = s.avg
    from (select count(*) n, round(avg(stars)::numeric,2) avg from reviews where ratee_profile_id = new.ratee_profile_id) s
   where p.id = new.ratee_profile_id;
  if new.ratee_org_id is not null then
    update orgs o set rating_count = s.n, rating_avg = s.avg
      from (select count(*) n, round(avg(stars)::numeric,2) avg from reviews where ratee_org_id = new.ratee_org_id) s
     where o.id = new.ratee_org_id;
  end if;
  return null;
end $$;
create trigger t_review_agg after insert on reviews for each row execute function trg_review_agg();

-- suppliers cannot join clinic orgs
create or replace function trg_org_member_rules() returns trigger language plpgsql as $$
declare k org_kind; r user_role;
begin
  select kind into k from orgs where id = new.org_id;
  select role into r from profiles where id = new.profile_id;
  if k = 'clinic' and not fn_has_role(new.profile_id, 'clinic') and r = 'supplier' then raise exception 'Supplier accounts cannot join a clinic.' using errcode='P0001'; end if;
  if k = 'supplier' and not fn_has_role(new.profile_id, 'supplier') then raise exception 'Only supplier accounts can join a supplier.' using errcode='P0001'; end if;
  return new;
end $$;
create trigger t_org_member_rules before insert on org_members for each row execute function trg_org_member_rules();

-- ───────────────────────── views (public projection only) ─────────────────────────
create view public_listings as
select l.ref, l.kind, l.role_needed, l.specialty, l.status,
       coalesce(o.name, l.clinic_name) as clinic_name,
       (o.verification_status = 'verified') as clinic_verified,
       l.contact_name,
       s.name as state, d.name as district, l.state_id, l.district_id, l.area,
       l.rate_amount_sen, l.rate_unit, l.rate_percent, l.rate_note,
       l.requirements, l.notes, l.posted_at, l.expires_at,
       p.verification_status = 'verified' as poster_verified,
       coalesce(o.rating_avg, p.rating_avg) as rating_avg,
       coalesce(o.rating_count, p.rating_count) as rating_count,
       (select coalesce(jsonb_agg(jsonb_build_object('date', ls.slot_date, 'part', ls.part,
                 'start', to_char(ls.start_time,'HH24:MI'), 'end', to_char(ls.end_time,'HH24:MI'))
                 order by ls.slot_date, ls.start_time), '[]')
          from listing_slots ls where ls.listing_id = l.id) as slots,
       (select min(slot_date) from listing_slots ls where ls.listing_id = l.id) as first_date,
       l.country_code
  from listings l
  join profiles p on p.id = l.poster_id
  left join orgs o on o.id = l.clinic_org_id
  left join regions s on s.id = l.state_id
  left join regions d on d.id = l.district_id
 where l.status in ('open','filled','expired');

create view public_events as
select e.ref, e.title, e.organiser_name, e.starts_at, e.ends_at, e.is_online, e.venue,
       r.name as state, e.url, e.fee_sen, e.cpd_points, e.description
  from events e left join regions r on r.id = e.state_id
 where e.status = 'approved' and coalesce(e.ends_at, e.starts_at) >= now() - interval '1 day';

-- ───────────────────────── functions ─────────────────────────
-- F6: search returns public projection only. Sort: newest | date | rate.
create or replace function search_listings(
  p_role role_needed default null, p_kinds listing_kind[] default null,
  p_state_ids int[] default null, p_district_ids int[] default null,
  p_date_from date default null, p_date_to date default null,
  p_min_rate_sen bigint default null, p_q text default null,
  p_sort text default 'newest', p_limit int default 20, p_offset int default 0,
  p_include_closed boolean default false)
returns setof public_listings language sql stable as $$
  select pl.* from public_listings pl
   where (p_include_closed or pl.status = 'open')
     and (p_role is null or pl.role_needed = p_role)
     and (p_kinds is null or pl.kind = any(p_kinds))
     and (p_state_ids is null or cardinality(p_state_ids) = 0 or pl.state_id = any(p_state_ids))
     and (p_district_ids is null or cardinality(p_district_ids) = 0 or pl.district_id = any(p_district_ids))
     and (p_min_rate_sen is null or pl.rate_amount_sen >= p_min_rate_sen or pl.rate_percent is not null)
     and (p_date_from is null or exists (select 1 from jsonb_array_elements(pl.slots) x
            where (x->>'date')::date >= p_date_from and (p_date_to is null or (x->>'date')::date <= p_date_to))
          or (pl.kind = 'permanent'))
     and (p_q is null or (coalesce(pl.clinic_name,'') || ' ' || coalesce(pl.area,'') || ' ' ||
          coalesce(pl.district,'') || ' ' || coalesce(pl.specialty,'') || ' ' || coalesce(pl.notes,'')) ilike '%' || p_q || '%')
   order by
     case when p_sort = 'rate' then coalesce(pl.rate_amount_sen, 0) end desc nulls last,
     case when p_sort = 'date' then pl.first_date end asc nulls last,
     pl.posted_at desc nulls last
   limit least(greatest(p_limit,1),50) offset greatest(p_offset,0)
$$;

-- publish: open + expiry + alert fan-out (alerts ≤5/day/user enforced at enqueue)
create or replace function fn_publish_listing(p_id uuid) returns listings language plpgsql as $$
declare l listings; last_day date;
begin
  select max(slot_date) into last_day from listing_slots where listing_id = p_id;
  update listings set status = 'open', posted_at = now(), missing_fields = '{}',
         expires_at = case when kind = 'permanent' or last_day is null then now() + interval '30 days'
                           else ((last_day + 1)::timestamp at time zone 'Asia/Kuala_Lumpur') end
   where id = p_id and status in ('draft','pending_review')
   returning * into l;
  if l.id is null then raise exception 'Listing not publishable.' using errcode='P0001'; end if;
  perform fn_enqueue_alerts(l.id);
  return l;
end $$;

create or replace function fn_enqueue_alerts(p_listing uuid) returns int language plpgsql as $$
declare n int;
begin
  with l as (select * from listings where id = p_listing and status = 'open'),
  hits as (
    select distinct on (ss.profile_id) ss.profile_id, ss.id ssid
      from saved_searches ss join l on true
      join profiles p on p.id = ss.profile_id
     where ss.active and p.tg_started_bot and p.banned_at is null and p.erased_at is null
       and ss.profile_id <> l.poster_id
       and ss.role_needed = l.role_needed and l.kind = any(ss.kinds)
       and (cardinality(ss.state_ids) = 0 or l.state_id = any(ss.state_ids))
       and (cardinality(ss.district_ids) = 0 or l.district_id = any(ss.district_ids))
       and (ss.min_rate_sen is null or l.rate_percent is not null or l.rate_amount_sen >= ss.min_rate_sen)
       and exists (select 1 from consent_current c where c.profile_id = ss.profile_id
                    and c.purpose = 'platform_use' and c.granted)
  )
  insert into alert_deliveries(profile_id, listing_id, saved_search_id, status)
  select h.profile_id, p_listing, h.ssid,
         case when (select count(*) from alert_deliveries d where d.profile_id = h.profile_id
                     and d.status in ('queued','sent')
                     and d.created_at >= date_trunc('day', now() at time zone 'Asia/Kuala_Lumpur') at time zone 'Asia/Kuala_Lumpur') >= 5
              then 'skipped' else 'queued' end
    from hits h
  on conflict (profile_id, listing_id) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- latest consent per purpose
create view consent_current as
select distinct on (profile_id, purpose) profile_id, purpose, granted, notice_version, created_at
  from consent_log order by profile_id, purpose, created_at desc, id desc;

-- cron */15m
create or replace function fn_expire_listings() returns int language plpgsql as $$
declare n int;
begin
  update listings set status = 'expired' where status = 'open' and expires_at < now();
  get diagnostics n = row_count;
  delete from listings where status = 'draft' and created_at < now() - interval '48 hours';  -- PDPA: no stale raw text
  delete from bot_state where updated_at < now() - interval '7 days';
  update join_requests set status = 'expired', decided_at = now()
   where status in ('pending','challenged') and created_at < now() - interval '24 hours';
  return n;
end $$;

-- cron daily 17:00 UTC (01:00 MYT)
create or replace function fn_apc_expiry() returns int language plpgsql as $$
declare n int;
begin
  update profiles set verification_status = 'expired'
   where role = 'doctor' and verification_status = 'verified' and apc_expiry < (now() at time zone 'Asia/Kuala_Lumpur')::date;
  get diagnostics n = row_count; return n;
end $$;

-- PDPA s.43A data portability
create or replace function fn_export_profile(p_id uuid) returns jsonb language sql stable as $$
  select jsonb_build_object(
    'profile', (select to_jsonb(p) - 'strikes' from profiles p where id = p_id),
    'roles', (select coalesce(jsonb_agg(r),'[]') from profile_roles r where profile_id = p_id),
    'consents', (select coalesce(jsonb_agg(c order by c.created_at),'[]') from consent_log c where profile_id = p_id),
    'listings', (select coalesce(jsonb_agg(l - 'raw_text'),'[]') from (select to_jsonb(l) l from listings l where poster_id = p_id) x),
    'applications', (select coalesce(jsonb_agg(a),'[]') from applications a where applicant_id = p_id),
    'saved_searches', (select coalesce(jsonb_agg(s),'[]') from saved_searches s where profile_id = p_id),
    'reviews_given', (select coalesce(jsonb_agg(r),'[]') from reviews r where rater_id = p_id),
    'exported_at', now())
$$;

-- erasure: anonymise PII, close listings; consent_log kept as legal evidence of lawful processing
create or replace function fn_erase_profile(p_id uuid) returns void language plpgsql as $$
begin
  update listings set status = 'cancelled' where poster_id = p_id and status in ('open','draft','pending_review');
  update listings set raw_text = null, contact_name = null where poster_id = p_id;
  update applications set status = 'withdrawn' where applicant_id = p_id and status in ('applied','shortlisted');
  update applications set message = null where applicant_id = p_id;
  delete from saved_searches where profile_id = p_id;
  delete from alert_deliveries where profile_id = p_id;
  update reviews set comment = null where rater_id = p_id;
  delete from org_members where profile_id = p_id;
  delete from verifications where profile_id = p_id;
  delete from profile_roles where profile_id = p_id;
  update profiles set workplace = null, tg_username = null, display_name = 'Deleted user', full_name = null, phone = null,
         email = null, bio = null, mdc_reg_no = null, apc_no = null, ca_cert_no = null, specialty = null,
         tg_started_bot = false, erased_at = now()
   where id = p_id;
  insert into audit_log(actor, action, entity, entity_id) values ('system','erase','profile',p_id::text);
end $$;

-- Web access details (D-28): full name, roles (+ years each), workplace, phone, email, MMC no. for registered doctors.
-- d = {full_name, workplace, phone, email, mdc_no, doctor_segment, roles:[{role, years}]}
create or replace function fn_submit_details(p_id uuid, d jsonb) returns void language plpgsql as $$
declare
  p profiles;
  v_name  text := btrim(coalesce(d->>'full_name', ''));
  v_work  text := btrim(coalesce(d->>'workplace', ''));
  v_phone text := regexp_replace(coalesce(d->>'phone', ''), '[\s().-]', '', 'g');
  v_email text := lower(btrim(coalesce(d->>'email', '')));
  v_mdc   text := nullif(upper(regexp_replace(coalesce(d->>'mdc_no', ''), '\s', '', 'g')), '');
  v_seg   text := nullif(d->>'doctor_segment', '');
  r jsonb; v_role user_role; v_years int; v_roles user_role[] := '{}'; v_primary user_role; v_pseg segment;
begin
  select * into p from profiles where id = p_id for update;
  if p.id is null or p.erased_at is not null then raise exception 'Profile not found.' using errcode='P0001'; end if;
  if length(v_name) < 3 or length(v_name) > 100 then raise exception 'Please enter your full name.' using errcode='P0001'; end if;
  if length(v_work) < 2 or length(v_work) > 120 then raise exception 'Please enter your current workplace.' using errcode='P0001'; end if;
  if v_phone ~ '^\+?60' then v_phone := '0' || regexp_replace(v_phone, '^\+?60', ''); end if;
  if v_phone !~ '^0[1-9][0-9]{7,9}$' then raise exception 'Please enter a valid Malaysian phone number.' using errcode='P0001'; end if;
  v_phone := '+6' || v_phone;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' or length(v_email) > 254 then raise exception 'Please enter a valid email address.' using errcode='P0001'; end if;
  if jsonb_typeof(d->'roles') is distinct from 'array' or jsonb_array_length(d->'roles') = 0 then
    raise exception 'Pick at least one role.' using errcode='P0001'; end if;

  delete from profile_roles where profile_id = p_id;
  for r in select * from jsonb_array_elements(d->'roles') loop
    if coalesce(r->>'role', '') not in ('doctor','ca','ma','clinic','supplier') then raise exception 'Unknown role.' using errcode='P0001'; end if;
    v_role := (r->>'role')::user_role;
    if coalesce(r->>'years', '') !~ '^[0-9]{1,2}$' or (r->>'years')::int > 60 then
      raise exception 'Please enter years of experience (0–60) for each role.' using errcode='P0001'; end if;
    v_years := (r->>'years')::int;
    insert into profile_roles values (p_id, v_role, v_years) on conflict (profile_id, role) do update set years_experience = excluded.years_experience;
    v_roles := v_roles || v_role;
  end loop;

  v_primary := case when 'doctor' = any(v_roles) then 'doctor' when 'ca' = any(v_roles) then 'ca' when 'ma' = any(v_roles) then 'ma'
                    when 'clinic' = any(v_roles) then 'clinic' else 'supplier' end::user_role;
  if v_primary = 'doctor' then
    v_seg := coalesce(v_seg, case when p.role = 'doctor' then p.segment::text end, 'gp');
    if v_seg not in ('gp','specialist','medical_student','houseman') then raise exception 'Unknown doctor type.' using errcode='P0001'; end if;
    if v_seg in ('gp','specialist') and (v_mdc is null or v_mdc !~ '^[A-Z0-9/-]{3,20}$') then   -- Medical Act 1971 (Act 50)
      raise exception 'MMC registration number is required for doctors.' using errcode='P0001'; end if;
    v_pseg := v_seg::segment;
  elsif v_primary = 'ca' then v_pseg := 'locum_ca';
  elsif v_primary = 'ma' then v_pseg := 'locum_ma';
  elsif v_primary = 'clinic' then v_pseg := case when p.segment in ('clinic_provider','clinic_manager') then p.segment else 'clinic_provider' end;
  else v_pseg := case when p.segment in ('supplier','event_organiser') then p.segment else 'supplier' end;
  end if;

  update profiles set full_name = v_name, workplace = v_work, phone = v_phone, email = v_email,
         mdc_reg_no = coalesce(v_mdc, mdc_reg_no), role = v_primary, segment = v_pseg,
         years_experience = (select years_experience from profile_roles where profile_id = p_id and role = v_primary),
         display_name = coalesce(nullif(display_name, ''), v_name),
         details_submitted_at = coalesce(details_submitted_at, now()), updated_at = now()
   where id = p_id;

  if v_mdc is not null and not exists (select 1 from verifications where profile_id = p_id and kind = 'mdc' and number = v_mdc and status in ('pending','verified')) then
    insert into verifications (profile_id, kind, number) values (p_id, 'mdc', v_mdc);
    update profiles set verification_status = 'pending' where id = p_id and verification_status in ('unverified','rejected');
  end if;
end $$;

-- ───────────────────────── security: deny-all ─────────────────────────
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all tables in schema public from anon, authenticated';
    execute 'revoke all on all sequences in schema public from anon, authenticated';
    execute 'revoke execute on all functions in schema public from anon, authenticated, public';
  end if;
end $$;
-- views run with owner rights → expose nothing to anon either (security_invoker keeps RLS semantics)
alter view public_listings set (security_invoker = on);
alter view public_events   set (security_invoker = on);
alter view consent_current set (security_invoker = on);

commit;
