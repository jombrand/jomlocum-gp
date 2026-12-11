-- Demo data for local dev / screenshots ONLY. Never run in production.
do $$
declare c uuid; l uuid; st int; ds int;
  rows text[][] := array[
    ['locum_vacancy','doctor','Klinik Mesra','Selangor','Petaling','Subang Jaya','4500','hour','40','Dr Wong'],
    ['locum_vacancy','ca','Klinik Keluarga Cheras','Kuala Lumpur','Kuala Lumpur','Cheras','1200','hour',null,'Ms Lee'],
    ['locum_vacancy','doctor','Pusat Perubatan Ceria','Johor','Johor Bahru','Skudai','35000','day',null,'Dr Hafiz'],
    ['permanent','doctor','Bright Medical Group','Penang','Timur Laut','Georgetown','800000','month',null,'HR Team'],
    ['locum_vacancy','ma','Klinik Harmoni','Perak','Kinta','Ipoh','2500','hour',null,'Dr Siti'],
    ['permanent','ca','Gentle Medical Care','Selangor','Hulu Langat','Kajang','220000','month',null,'Puan Aida']];
  r text[]; i int := 0;
begin
  insert into profiles (tg_user_id, role, segment, display_name, onboarded_at, tg_started_bot)
    values (9000001, 'clinic', 'clinic_manager', 'Demo Clinic', now(), false)
    on conflict (tg_user_id) do update set role = 'clinic' returning id into c;
  perform fn_save_clinic(c, 'Demo Medical Group', '0123456789', 'demo@example.com');   -- D-46: clinic details before posting
  foreach r slice 1 in array rows loop
    i := i + 1;
    select id into st from regions where level = 1 and name = r[4];
    select id into ds from regions where level = 2 and parent_id = st and name = r[5];
    insert into listings (kind, role_needed, poster_id, clinic_name, state_id, district_id, area, rate_amount_sen, rate_unit, rate_percent,
                          rate_note, contact_name, source, status)
      values (r[1]::listing_kind, r[2]::role_needed, c, r[3], st, ds, r[6], r[7]::bigint, r[8]::rate_unit, r[9]::numeric,
              case when r[9] is not null then 'whichever is higher' end, r[10], 'admin', 'draft') returning id into l;
    if r[1] = 'locum_vacancy' then
      insert into listing_slots (listing_id, slot_date, part, start_time, end_time)
        values (l, current_date + i * 2, 'custom', '09:00', '18:00'), (l, current_date + i * 2 + 1, 'full_day', null, null);
    end if;
    perform fn_publish_listing(l);
  end loop;
  insert into events (title, organiser_name, submitted_by, starts_at, is_online, venue, state_id, fee_sen, cpd_points, status, description)
    values ('Practical Dermatology for GPs', 'Demo Medical Academy', c, now() + interval '20 days', false, 'Sunway Pyramid Convention Centre',
            (select id from regions where name = 'Selangor' and level = 1), 45000, 6, 'approved', 'Full-day CPD workshop on common skin conditions in primary care.'),
           ('Telemedicine for GP Clinics Webinar', 'Demo Supplier Sdn Bhd', c, now() + interval '9 days', true, null, null, 0, 2, 'approved', null);
end $$;
