-- D-49: one submission with many dates = ONE listing (one Telegram card), shown on the web as one card per date.
-- Applicants may apply for a single date (applications.slot_date); null = whole listing (Telegram card / bot).

alter table applications add column if not exists slot_date date;
alter table applications drop constraint if exists applications_listing_id_applicant_id_key;
create unique index if not exists applications_listing_applicant_date_uq
  on applications (listing_id, applicant_id, coalesce(slot_date, 'infinity'::date));

create or replace view public_listing_dates as
select pl.*, d.slot_date, d.slot
  from public_listings pl
  left join lateral (select (x->>'date')::date as slot_date, x as slot from jsonb_array_elements(pl.slots) x) d on true;
alter view public_listing_dates set (security_invoker = on);

create or replace function search_listing_dates(
  p_role role_needed default null, p_kinds listing_kind[] default null,
  p_state_ids int[] default null, p_district_ids int[] default null,
  p_date_from date default null, p_date_to date default null,
  p_min_rate_sen bigint default null, p_q text default null,
  p_sort text default 'newest', p_limit int default 20, p_offset int default 0,
  p_include_closed boolean default false)
returns setof public_listing_dates language sql stable as $$
  select pl.* from public_listing_dates pl
   where (p_include_closed or pl.status = 'open')
     and (p_include_closed or pl.slot_date is null or pl.slot_date >= (now() at time zone 'Asia/Kuala_Lumpur')::date)   -- past dates drop off
     and (p_role is null or pl.role_needed = p_role)
     and (p_kinds is null or pl.kind = any(p_kinds))
     and (p_state_ids is null or cardinality(p_state_ids) = 0 or pl.state_id = any(p_state_ids))
     and (p_district_ids is null or cardinality(p_district_ids) = 0 or pl.district_id = any(p_district_ids))
     and (p_min_rate_sen is null or pl.rate_amount_sen >= p_min_rate_sen or pl.rate_percent is not null)
     and (p_date_from is null or pl.slot_date >= p_date_from or (pl.slot_date is null and pl.kind = 'permanent'))
     and (p_date_to is null or pl.slot_date <= p_date_to or (pl.slot_date is null and pl.kind = 'permanent'))
     and (p_q is null or (coalesce(pl.clinic_name,'') || ' ' || coalesce(pl.area,'') || ' ' ||
          coalesce(pl.district,'') || ' ' || coalesce(pl.specialty,'') || ' ' || coalesce(pl.notes,'')) ilike '%' || p_q || '%')
   order by
     case when p_sort = 'rate' then coalesce(pl.rate_amount_sen, 0) end desc nulls last,
     case when p_sort = 'date' then pl.slot_date end asc nulls last,
     pl.posted_at desc nulls last, pl.slot_date asc nulls last
   limit least(greatest(p_limit,1),50) offset greatest(p_offset,0)
$$;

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
  if new.slot_date is not null and not exists (select 1 from listing_slots where listing_id = l.id and slot_date = new.slot_date) then
    raise exception 'That date is not part of this listing.' using errcode='P0001'; end if;   -- D-49
  if a.phone is null then raise exception 'Please share your phone number before applying.' using errcode='P0001'; end if;   -- D-45
  if l.kind = 'available' then
    if not fn_has_role(a.id, 'clinic') then raise exception 'Only clinics can contact available locums.' using errcode='P0001'; end if;
    return new;
  end if;
  if a.role is null or a.onboarded_at is null then
    raise exception 'Please complete your profile first.' using errcode='P0001'; end if;
  if l.role_needed = 'doctor' then
    if not fn_has_role(a.id, 'doctor') or a.segment in ('medical_student','houseman') then
      raise exception 'This job is for registered doctors only.' using errcode='P0001'; end if;
    last_day := new.slot_date;   -- D-49: applying for one date → APC must cover that date only
    if last_day is null then select max(slot_date) into last_day from listing_slots where listing_id = l.id; end if;
    if a.apc_expiry is null or a.apc_expiry < coalesce(last_day, current_date) then
      raise exception 'Please add a valid APC (expiry date) to your profile before applying.' using errcode='P0001'; end if;
  elsif l.role_needed = 'ma' and not fn_has_role(a.id, 'ma') then
    raise exception 'This job is for medical assistants only.' using errcode='P0001';
  elsif l.role_needed = 'ca' and not fn_has_role(a.id, 'ca') then
    raise exception 'This job is for clinic assistants only.' using errcode='P0001';
  end if;
  return new;
end $$;
