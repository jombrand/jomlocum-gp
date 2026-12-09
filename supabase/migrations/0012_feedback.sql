-- Owner 8 Dec: private feedback / error reports to admins (no direct DMs to admins). Only the sender and admins ever see it.
create sequence if not exists ref_f;
create table if not exists feedback (
  id           uuid primary key default gen_random_uuid(),
  ref          text unique not null default fn_fmt_ref('F', nextval('ref_f')),
  profile_id   uuid references profiles(id) on delete cascade,
  tg_user_id   bigint not null,
  text         text check (length(text) <= 4000),
  photo_file_id text,
  status       text not null default 'open' check (status in ('open', 'replied', 'closed')),
  delivered_at timestamptz,          -- reached ≥1 admin (admin watch retries until then)
  created_at   timestamptz not null default now(),
  replied_at   timestamptz
);
create index if not exists feedback_open on feedback(status) where status = 'open';
alter table feedback enable row level security;

-- PDPA s.30 access: feedback in export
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
    'feedback', (select coalesce(jsonb_agg(f order by f.created_at),'[]') from feedback f where profile_id = p_id),
    'exported_at', now())
$$;

-- PDPA erasure: feedback text removed with the account
create or replace function trg_feedback_erase() returns trigger language plpgsql as $$
begin
  if new.erased_at is not null and old.erased_at is null then delete from feedback where profile_id = new.id; end if;
  return new;
end $$;
drop trigger if exists t_feedback_erase on profiles;
create trigger t_feedback_erase after update of erased_at on profiles for each row execute function trg_feedback_erase();
