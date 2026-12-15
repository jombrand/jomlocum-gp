-- D-58b: a restricted account also cannot submit supplier promos or events (owner 15 Dec).
create or replace function trg_restricted() returns trigger language plpgsql as $$
declare pid uuid; r timestamptz;
begin
  if tg_table_name = 'listings' then pid := new.poster_id;
  elsif tg_table_name = 'applications' then pid := new.applicant_id;
  elsif tg_table_name = 'promos' then pid := new.poster_id;
  else pid := new.submitted_by; end if;
  select restricted_until into r from profiles where id = pid;
  if r is not null and r > now() then
    raise exception 'Your account is restricted until % after a confirmed report. To appeal, send /feedback.', to_char(r at time zone 'Asia/Kuala_Lumpur', 'DD Mon YYYY') using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists t_00_restricted_promo on promos;
create trigger t_00_restricted_promo before insert on promos for each row execute function trg_restricted();
drop trigger if exists t_00_restricted_event on events;
create trigger t_00_restricted_event before insert on events for each row execute function trg_restricted();
