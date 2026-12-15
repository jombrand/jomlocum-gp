-- D-58 (owner 15 Dec 2026): two-way member reports (poster ↔ applicant) → admin due diligence → Ban / Restrict / Dismiss → optional public community notice
-- after a 24 h right of reply (admin may post at once). Reports reuse the 💬 Feedback pipeline (feedback.kind = 'report').
create sequence if not exists ref_rf;

alter table feedback add column if not exists kind text not null default 'feedback' check (kind in ('feedback', 'report'));

alter table risk_flags add column if not exists ref text unique default fn_fmt_ref('RF', nextval('ref_rf'));
alter table risk_flags add column if not exists listing_id uuid references listings(id) on delete set null;
alter table risk_flags add column if not exists application_id uuid references applications(id) on delete set null;
alter table risk_flags add column if not exists feedback_id uuid references feedback(id) on delete set null;
alter table risk_flags add column if not exists reply_requested_at timestamptz;
alter table risk_flags add column if not exists reply_due_at timestamptz;
alter table risk_flags add column if not exists replied_at timestamptz;
alter table risk_flags add column if not exists reply_nudged_at timestamptz;
alter table risk_flags add column if not exists outcome text check (outcome in ('banned', 'restricted', 'dismissed'));
alter table risk_flags add column if not exists notice_text text;
alter table risk_flags add column if not exists notice_due_at timestamptz;          -- scheduled public notice (24 h right of reply)
alter table risk_flags add column if not exists notice_hold boolean not null default false;   -- subject replied: admin decides
alter table risk_flags add column if not exists notice_tg_message_id bigint;
alter table risk_flags add column if not exists announced_at timestamptz;
alter table risk_flags add column if not exists notice_removed_at timestamptz;
update risk_flags set ref = fn_fmt_ref('RF', nextval('ref_rf')) where ref is null;
-- one report per reporter, subject and job
create unique index if not exists risk_flags_one_per_job on risk_flags (reporter_id, subject_profile_id, listing_id) where listing_id is not null;

-- restriction: cannot apply for or post jobs until the date (group mute is set by the bot)
alter table profiles add column if not exists restricted_until timestamptz;
create or replace function trg_restricted() returns trigger language plpgsql as $$
declare pid uuid; r timestamptz;
begin
  if tg_table_name = 'listings' then pid := new.poster_id; else pid := new.applicant_id; end if;
  select restricted_until into r from profiles where id = pid;
  if r is not null and r > now() then
    raise exception 'Your account is restricted until % after a confirmed report. To appeal, send /feedback.', to_char(r at time zone 'Asia/Kuala_Lumpur', 'DD Mon YYYY') using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists t_00_restricted_listing on listings;   -- t_00_ sorts first: the restriction message wins over other rule errors
create trigger t_00_restricted_listing before insert on listings for each row execute function trg_restricted();
drop trigger if exists t_00_restricted_application on applications;
create trigger t_00_restricted_application before insert on applications for each row execute function trg_restricted();

-- internal moderation state stays out of the member's own export
create or replace function fn_export_profile(p_id uuid) returns jsonb language sql stable as $$
  select jsonb_build_object(
    'profile', (select to_jsonb(p) - 'strikes' - 'final_chance' - 'strike_review_at' - 'restricted_until' from profiles p where id = p_id),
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
