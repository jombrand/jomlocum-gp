-- D-45: job posting = clinic / supplier / event organiser only; phone required to apply.
create or replace function trg_listing_rules() returns trigger language plpgsql as $$
declare p profiles;
begin
  select * into p from profiles where id = new.poster_id;
  if p.banned_at is not null then raise exception 'Your account cannot post right now.' using errcode='P0001'; end if;
  -- D-45: only clinics, suppliers and event organisers post jobs. Doctors/Clinic Assistant view, apply, and post their own availability.
  -- INSERT only: existing listings by other roles keep working (status edits, expiry).
  if tg_op = 'INSERT' and new.kind in ('locum_vacancy','permanent') and not (fn_has_role(p.id,'clinic') or fn_has_role(p.id,'supplier')) then
    raise exception 'Only clinics, suppliers and event organisers can post jobs.' using errcode = 'P0001';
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
