-- D-46: anyone signing up as a clinic gives clinic name, clinic phone, clinic email (self-declared; format checks only).
-- Stored as the member's clinic org (orgs kind 'clinic' + org_members owner).

create or replace function fn_my_phone(t text) returns text language sql immutable as $$
  select case when x ~ '^0[1-9][0-9]{7,9}$' then '+6' || x end
    from (select case when y ~ '^\+?60' then '0' || regexp_replace(y, '^\+?60', '') else y end x
            from (select regexp_replace(coalesce(t, ''), '[\s().-]', '', 'g') y) a) b
$$;

create or replace function fn_clinic_ready(p_id uuid) returns boolean language sql stable as $$
  select exists (select 1 from orgs o join org_members m on m.org_id = o.id
                  where m.profile_id = p_id and o.kind = 'clinic' and o.name <> '' and o.phone is not null and o.email is not null)
$$;

create or replace function fn_save_clinic(p_id uuid, p_name text, p_phone text, p_email text) returns uuid language plpgsql as $$
declare v_name text := btrim(coalesce(p_name, '')); v_phone text := fn_my_phone(p_phone); v_email text := lower(btrim(coalesce(p_email, ''))); v_org uuid;
begin
  if length(v_name) < 3 or length(v_name) > 100 then raise exception 'Please enter the clinic name, e.g. Klinik XXX.' using errcode='P0001'; end if;
  if v_phone is null then raise exception 'Please enter a valid clinic phone number.' using errcode='P0001'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' or length(v_email) > 254 then raise exception 'Please enter a valid clinic email.' using errcode='P0001'; end if;
  if not fn_has_role(p_id, 'clinic') then
    insert into profile_roles (profile_id, role, years_experience) values (p_id, 'clinic', 0) on conflict do nothing;
  end if;
  select o.id into v_org from orgs o join org_members m on m.org_id = o.id where m.profile_id = p_id and o.kind = 'clinic' order by m.is_owner desc limit 1;
  if v_org is null then
    insert into orgs (kind, name, phone, email, created_by) values ('clinic', v_name, v_phone, v_email, p_id) returning id into v_org;
    insert into org_members (org_id, profile_id, is_owner) values (v_org, p_id, true);
  else
    update orgs set name = v_name, phone = v_phone, email = v_email where id = v_org;
  end if;
  return v_org;
end $$;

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

  if 'clinic' = any(v_roles) then   -- D-46
    perform fn_save_clinic(p_id, d->>'clinic_name', d->>'clinic_phone', d->>'clinic_email');
  end if;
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

end $$;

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
  -- D-46: a clinic poster must have registered the clinic (name, phone, email; self-declared)
  if tg_op = 'INSERT' and new.kind in ('locum_vacancy','permanent') and not fn_has_role(p.id,'supplier') and not fn_clinic_ready(p.id) then
    raise exception 'Please add your clinic details (name, phone, email) first.' using errcode = 'P0001';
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

