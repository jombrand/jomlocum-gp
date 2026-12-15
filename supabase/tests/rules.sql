-- SQL rule tests. Run: scripts/test_sql.sh  (fresh DB, migration + seed applied first)
\set ON_ERROR_STOP 1
begin;

create or replace function pg_temp.expect_error(sql text, needle text) returns void language plpgsql as $$
begin
  begin execute sql;
  exception when others then
    if position(needle in sqlerrm) = 0 then raise exception 'expected "%" got "%"', needle, sqlerrm; end if;
    return;
  end;
  raise exception 'expected error "%" but statement succeeded: %', needle, sql;
end $$;

do $$
declare
  sel int; pet int; kl int;
  clinic uuid; gp uuid; student uuid; ca uuid; sup uuid; seeker uuid;
  v listings; a listings; app uuid; n int; ss int; ss_p uuid; cl2 uuid;
begin
  select id into sel from regions where slug='selangor' and level=1;
  select id into pet from regions where slug='petaling';
  select id into kl  from regions where slug='kuala-lumpur' and level=1;

  insert into profiles(tg_user_id, role, segment, display_name, onboarded_at, tg_started_bot)
    values (1,'clinic','clinic_manager','Klinik A',now(),true) returning id into clinic;
  insert into profiles(tg_user_id, role, segment, display_name, onboarded_at, apc_no, apc_expiry, tg_started_bot)
    values (2,'doctor','gp','Dr Lim',now(),'APC1', current_date + 200, true) returning id into gp;
  insert into profiles(tg_user_id, role, segment, display_name, onboarded_at)
    values (3,'doctor','medical_student','Stu',now()) returning id into student;
  insert into profiles(tg_user_id, role, segment, display_name, onboarded_at, tg_started_bot)
    values (4,'ca','locum_ca','Aina',now(),true) returning id into ca;
  insert into profiles(tg_user_id, role, segment, display_name, onboarded_at)
    values (5,'supplier','supplier','DentSupply',now()) returning id into sup;
  insert into profiles(tg_user_id, role, segment, display_name, onboarded_at, apc_expiry, tg_started_bot)
    values (6,'doctor','gp','Dr Seek',now(), current_date + 30, true) returning id into seeker;
  insert into consent_log(profile_id,purpose,granted,notice_version,channel)
    select id,'platform_use',true,'v1','telegram' from profiles;
  update profiles set phone = '+601200000' || tg_user_id;   -- D-45: phone required to apply

  -- T0 D-46: clinic must register clinic name/phone/email before posting jobs (self-declared, format checks)
  perform pg_temp.expect_error(format($q$insert into listings(kind,role_needed,poster_id,clinic_name,source) values ('locum_vacancy','doctor',%L,'K','web')$q$, clinic), 'clinic details');
  perform pg_temp.expect_error(format($q$select fn_save_clinic(%L, 'KP', '0312345678', 'a@b.my')$q$, clinic), 'clinic name');
  perform pg_temp.expect_error(format($q$select fn_save_clinic(%L, 'Klinik A', '123', 'a@b.my')$q$, clinic), 'clinic phone');
  perform pg_temp.expect_error(format($q$select fn_save_clinic(%L, 'Klinik A', '03-1234 5678', 'nope')$q$, clinic), 'clinic email');
  perform fn_save_clinic(clinic, 'Klinik A', '03-1234 5678', 'Admin@KlinikA.my');
  assert fn_clinic_ready(clinic) and (select phone = '+60312345678' and email = 'admin@klinika.my' from orgs where created_by = clinic);
  perform fn_save_clinic(clinic, 'Klinik A Sdn Bhd', '03-1234 5678', 'admin@klinika.my');
  assert (select count(*) from orgs where created_by = clinic) = 1, 'clinic org updated, not duplicated';

  -- T1 segment/role coherence
  perform pg_temp.expect_error($q$insert into profiles(role,segment) values ('ca','gp')$q$, 'violates check');

  -- T2 rate mandatory once live; amount never policed (RM1/hr accepted)
  perform pg_temp.expect_error(format($q$insert into listings(kind,role_needed,poster_id,clinic_name,state_id,status,source)
     values ('locum_vacancy','doctor',%L,'K','%s','open','telegram')$q$, clinic, sel), 'rate_present');
  insert into listings(kind,role_needed,poster_id,clinic_name,state_id,district_id,rate_amount_sen,rate_unit,status,source)
    values ('locum_vacancy','doctor',clinic,'Klinik A',sel,pet,100,'hour','draft','telegram') returning * into v;
  assert v.ref ~ '^V[0-9]{4}$', 'ref format got ' || v.ref;
  insert into listing_slots(listing_id,slot_date,part) values (v.id, current_date + 3, 'full_day');

  -- T3 D-45: jobs = clinic / supplier / event organiser only; doctor & Clinic Assistant cannot post jobs (availability only)
  perform pg_temp.expect_error(format($q$insert into listings(kind,role_needed,poster_id,clinic_name,source)
     values ('locum_vacancy','ca',%L,'X','web')$q$, gp), 'Only clinics, suppliers');
  perform pg_temp.expect_error(format($q$insert into listings(kind,role_needed,poster_id,clinic_name,source)
     values ('permanent','ca',%L,'X','web')$q$, ca), 'Only clinics, suppliers');
  insert into listings(kind,role_needed,poster_id,clinic_name,source) values ('permanent','ca',sup,'DentSupply HQ','web');

  -- T4 student cannot post availability as doctor; doctor availability needs APC covering date
  perform pg_temp.expect_error(format($q$insert into listings(kind,role_needed,poster_id,source) values ('available','doctor',%L,'web')$q$, student),
     'Medical students and housemen');
  insert into listings(kind,role_needed,poster_id,state_id,rate_amount_sen,rate_unit,source)
    values ('available','doctor',seeker,kl,4000,'hour','web') returning * into a;
  assert a.ref ~ '^A[0-9]{4}$';
  perform pg_temp.expect_error(format($q$insert into listing_slots(listing_id,slot_date) values (%L, current_date + 60)$q$, a.id), 'APC must be valid');

  -- T5 saved search + publish → alert enqueued; poster excluded; daily cap 5
  insert into saved_searches(profile_id, role_needed, state_ids) values (gp,'doctor', array[sel]);
  insert into saved_searches(profile_id, role_needed, state_ids) values (seeker,'doctor', array[kl]);  -- wrong state
  perform fn_publish_listing(v.id);
  select count(*) into n from alert_deliveries where listing_id = v.id and status = 'queued';
  assert n = 1, 'expected 1 alert got ' || n;
  select * into v from listings where id = v.id;
  assert v.status = 'open' and v.expires_at > now() and v.posted_at is not null;

  -- T6 eligibility: ca cannot apply to doctor job; student cannot; gp can; poster cannot
  perform pg_temp.expect_error(format($q$insert into applications(listing_id,applicant_id) values (%L,%L)$q$, v.id, ca), 'registered doctors only');
  perform pg_temp.expect_error(format($q$insert into applications(listing_id,applicant_id) values (%L,%L)$q$, v.id, student), 'registered doctors only');
  perform pg_temp.expect_error(format($q$insert into applications(listing_id,applicant_id) values (%L,%L)$q$, v.id, clinic), 'own listing');
  update profiles set phone = null where id = gp;
  perform pg_temp.expect_error(format($q$insert into applications(listing_id,applicant_id) values (%L,%L)$q$, v.id, gp), 'phone number');
  update profiles set phone = '+60120000002' where id = gp;
  insert into applications(listing_id,applicant_id) values (v.id, gp) returning id into app;

  -- T7 review only after accepted; aggregates update
  perform pg_temp.expect_error(format($q$insert into reviews(application_id,rater_id,stars) values (%L,%L,5)$q$, app, clinic), 'only after');
  update applications set status='accepted' where id = app;
  insert into reviews(application_id,rater_id,stars) values (app, clinic, 4);
  insert into reviews(application_id,rater_id,stars) values (app, gp, 5);
  assert (select rating_avg from profiles where id = gp) = 4.00;
  assert (select rating_avg from profiles where id = clinic) = 5.00;

  -- T8 status change marks card dirty (F5)
  update listings set card_synced_at = now(), tg_message_id = 10 where id = v.id;
  update listings set status = 'filled' where id = v.id;
  assert (select card_synced_at is null and filled_at is not null from listings where id = v.id);

  -- T9 search returns public projection only, filters + sort
  select count(*) into n from search_listings(p_role => 'doctor', p_include_closed => true);
  assert n = 1, 'search got ' || n;
  perform pg_temp.expect_error($q$select raw_text from search_listings()$q$, 'does not exist');
  perform pg_temp.expect_error($q$select poster_id from public_listings$q$, 'does not exist');

  -- T10 consent append-only
  perform pg_temp.expect_error($q$update consent_log set granted=false$q$, 'append-only');
  perform pg_temp.expect_error($q$delete from consent_log$q$, 'append-only');

  -- T11 auto-expire
  update listings set status='open', expires_at = now() - interval '1 minute' where id = v.id;
  n := fn_expire_listings();
  assert n = 1 and (select status from listings where id = v.id) = 'expired';

  -- T12 alerts daily cap: 5 queued today → 6th skipped
  for i in 1..6 loop
    insert into listings(kind,role_needed,poster_id,clinic_name,state_id,rate_amount_sen,rate_unit,source)
      values ('locum_vacancy','doctor',clinic,'Klinik A',sel,5000,'hour','web') returning * into v;
    insert into listing_slots(listing_id,slot_date,part) values (v.id, current_date + 3 + i, 'full_day');   -- D-50: locums need a date
    perform fn_publish_listing(v.id);
  end loop;
  select count(*) filter (where status='queued'), count(*) filter (where status='skipped') into n, ss
    from alert_deliveries where profile_id = gp;
  assert n = 5 and ss = 2, format('cap: queued %s skipped %s', n, ss);   -- 1 earlier + 4 more queued; 2 skipped

  -- T13 supplier cannot join clinic org
  insert into orgs(kind,name) values ('clinic','Klinik A') returning id into app;
  perform pg_temp.expect_error(format($q$insert into org_members(org_id,profile_id) values (%L,%L)$q$, app, sup), 'Supplier accounts cannot join');

  -- T14 rejection code R1..R10 only
  perform pg_temp.expect_error($q$insert into moderation_log(subject_type,input_sha256,decision,rejection_code) values ('listing','x','reject','R11')$q$, 'check');

  -- T15 erasure anonymises + closes; export works
  assert (fn_export_profile(gp)->'profile'->>'display_name') = 'Dr Lim';
  perform fn_erase_profile(clinic);
  assert (select display_name = 'Deleted user' and erased_at is not null from profiles where id = clinic);
  assert not exists (select 1 from listings where poster_id = clinic and status = 'open');
  assert (select count(*) from consent_log where profile_id = clinic) = 1, 'consent evidence kept';

  -- T16 APC expiry downgrade
  update profiles set verification_status='verified', apc_expiry = current_date - 1 where id = seeker;
  assert fn_apc_expiry() = 1;

  -- T17 RLS enabled on every table
  assert not exists (select 1 from pg_tables where schemaname='public' and not rowsecurity), 'RLS off somewhere';

  -- T18 event ref
  insert into events(title,organiser_name,submitted_by,starts_at) values ('Endo Masterclass','MDA',gp, now()+interval '10 days');
  assert (select ref from events limit 1) = 'E0001';

  -- T19 web details: validation, multi-role, MMC → verification queue
  insert into profiles(tg_user_id, display_name) values (900, null) returning id into ss_p;
  perform pg_temp.expect_error(format($q$select fn_submit_details(%L, '{"full_name":"Dr Aina Rahman","workplace":"Klinik X","phone":"0123456789","email":"a@b.my","roles":[{"role":"clinic","years":"5"}]}')$q$, ss_p), 'clinic name');
  perform pg_temp.expect_error(format($q$select fn_submit_details(%L, '{"full_name":"Dr Aina Rahman","workplace":"Klinik X","phone":"0123456789","email":"a@b.my","roles":[{"role":"doctor","years":"5"}]}')$q$, ss_p), 'MMC registration');
  perform pg_temp.expect_error(format($q$select fn_submit_details(%L, '{"full_name":"Dr Aina Rahman","workplace":"Klinik X","phone":"12","email":"a@b.my","roles":[{"role":"ca","years":"5"}]}')$q$, ss_p), 'phone');
  perform pg_temp.expect_error(format($q$select fn_submit_details(%L, '{"full_name":"Dr Aina Rahman","workplace":"Klinik X","phone":"0123456789","email":"nope","roles":[{"role":"ca","years":"5"}]}')$q$, ss_p), 'email');
  perform pg_temp.expect_error(format($q$select fn_submit_details(%L, '{"full_name":"Dr Aina Rahman","workplace":"Klinik X","phone":"0123456789","email":"a@b.my","roles":[]}')$q$, ss_p), 'at least one role');
  perform fn_submit_details(ss_p, '{"full_name":"Dr Aina Rahman","workplace":"Klinik Aina, Bangi","phone":"+60 12-345 6789","email":"Aina@Example.my","mdc_no":"12345","clinic_name":"Klinik Aina","clinic_phone":"03-5555 1234","clinic_email":"klinik@aina.my","roles":[{"role":"doctor","years":"6"},{"role":"clinic","years":"2"}]}');
  assert (select role = 'doctor' and segment = 'gp' and phone = '+60123456789' and email = 'aina@example.my' and years_experience = 6
            and details_submitted_at is not null and verification_status = 'unverified' and mdc_reg_no = '12345' and display_name = 'Dr Aina Rahman' from profiles where id = ss_p);
  assert fn_has_role(ss_p, 'clinic') and fn_has_role(ss_p, 'doctor') and not fn_has_role(ss_p, 'supplier');
  assert not exists (select 1 from verifications where profile_id = ss_p and kind = 'mdc'), 'MMC is self-declared (D-44), no admin check';
  perform fn_submit_details(ss_p, '{"full_name":"Dr Aina Rahman","workplace":"Klinik Aina","phone":"0123456789","email":"a@b.my","mdc_no":"12345","clinic_name":"Klinik Aina","clinic_phone":"03-5555 1234","clinic_email":"klinik@aina.my","roles":[{"role":"doctor","years":"6"},{"role":"clinic","years":"2"}]}');
  assert (select mdc_reg_no from profiles where id = ss_p) = '12345';
  -- doctor + clinic owner may contact available locums (clinic capability via profile_roles)
  assert (fn_export_profile(ss_p)->'roles') is not null;

  -- T20 D-49: multi-date listing → one web row per upcoming date; apply per date
  insert into profiles(tg_user_id, role, segment, display_name, onboarded_at, phone) values (20, 'clinic', 'clinic_provider', 'Klinik B', now(), '+60120000020') returning id into cl2;
  perform fn_save_clinic(cl2, 'Klinik B', '03-2222 3333', 'b@klinik.my');
  insert into listings(kind,role_needed,poster_id,clinic_name,state_id,rate_amount_sen,rate_unit,source)
    values ('locum_vacancy','doctor',cl2,'Klinik A',sel,7000,'hour','web') returning * into v;
  insert into listing_slots(listing_id,slot_date,part) values (v.id, current_date - 2, 'full_day'), (v.id, current_date + 9, 'full_day'), (v.id, current_date + 5, 'full_day');
  perform fn_publish_listing(v.id);
  assert (select count(*) from search_listing_dates(p_q => 'Klinik A', p_sort => 'date', p_limit => 50) where ref = v.ref) = 2, 'past date hidden, 2 upcoming rows';
  assert (select array_agg(slot_date order by slot_date) from search_listing_dates(p_sort => 'date', p_limit => 50) where ref = v.ref) = array[current_date + 5, current_date + 9];
  assert (select (slot->>'date')::date from search_listing_dates(p_sort => 'date', p_limit => 50) where ref = v.ref limit 1) = current_date + 5, 'row carries its own slot';
  insert into applications(listing_id,applicant_id,slot_date) values (v.id, gp, current_date + 5);
  perform pg_temp.expect_error(format($q$insert into applications(listing_id,applicant_id,slot_date) values (%L,%L,current_date + 5)$q$, v.id, gp), 'duplicate key');
  insert into applications(listing_id,applicant_id,slot_date) values (v.id, gp, current_date + 9);
  perform pg_temp.expect_error(format($q$insert into applications(listing_id,applicant_id,slot_date) values (%L,%L,current_date + 7)$q$, v.id, gp), 'not part of this listing');

  -- T21 D-50: locum needs a date to publish; hiring may have none
  insert into listings(kind,role_needed,poster_id,clinic_name,state_id,rate_amount_sen,rate_unit,source)
    values ('locum_vacancy','ca',cl2,'Klinik B',sel,1500,'hour','web') returning * into v;
  perform pg_temp.expect_error(format($q$select fn_publish_listing(%L)$q$, v.id), 'date(s) for this locum');
  insert into listings(kind,role_needed,poster_id,clinic_name,state_id,rate_amount_sen,rate_unit,source)
    values ('permanent','ca',cl2,'Klinik B',sel,250000,'month','web') returning * into v;
  perform fn_publish_listing(v.id);

  -- T22 D-58 restriction blocks applying; one report per reporter, subject and job; reports get a RF ref
  update profiles set restricted_until = now() + interval '7 days' where id = ca;
  perform pg_temp.expect_error(format($q$insert into applications(listing_id, applicant_id) values (%L, %L)$q$, v.id, ca), 'restricted until');
  update profiles set restricted_until = null where id = ca;
  update profiles set restricted_until = now() + interval '7 days' where id = clinic;
  perform pg_temp.expect_error(format($q$insert into promos(poster_id, text) values (%L, 'sale')$q$, clinic), 'restricted until');
  update profiles set restricted_until = null where id = clinic;
  insert into risk_flags(subject_profile_id, reporter_id, category, evidence, listing_id) values (ca, cl2, 'no_show', 'did not show', v.id);
  perform pg_temp.expect_error(format($q$insert into risk_flags(subject_profile_id, reporter_id, category, evidence, listing_id) values (%L, %L, 'no_show', 'again', %L)$q$, ca, cl2, v.id), 'risk_flags_one_per_job');
  assert (select ref from risk_flags limit 1) like 'RF%', 'report ref';
  assert not (fn_export_profile(ca)->'profile' ? 'restricted_until'), 'moderation state not exported';

  raise notice 'ALL SQL RULE TESTS PASSED (19)';
end $$;

rollback;
