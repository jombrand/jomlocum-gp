-- D-57 (owner 13 Dec 2026): 3 strikes → admin decides (Ban | Extend 1 final chance); a breach on the final chance = automatic ban.
alter table profiles add column if not exists final_chance boolean not null default false;      -- admin extended: next breach bans
alter table profiles add column if not exists strike_review_at timestamptz;                      -- set while an admin decision is pending

-- internal moderation state stays out of the member's own export (same as strikes)
create or replace function fn_export_profile(p_id uuid) returns jsonb language sql stable as $$
  select jsonb_build_object(
    'profile', (select to_jsonb(p) - 'strikes' - 'final_chance' - 'strike_review_at' from profiles p where id = p_id),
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
