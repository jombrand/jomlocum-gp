-- D-44: MMC number is asked (enquiry, self-declared), not verified by admins. No verification row, no 'pending' status.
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

end $$;
update verifications set status = 'rejected', decided_at = now() where kind = 'mdc' and status = 'pending';
