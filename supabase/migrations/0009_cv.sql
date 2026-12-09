-- D-36: optional applicant CV/resume. Stored as a Telegram file_id only (no file copy on our side);
-- shared only with the poster of a listing the member applied to. Cleared on account erasure.
alter table profiles add column if not exists cv_file_id text,
                     add column if not exists cv_file_name text,
                     add column if not exists cv_mime text,
                     add column if not exists cv_uploaded_at timestamptz;

create or replace function trg_cv_erase() returns trigger language plpgsql as $$
begin
  if new.erased_at is not null and old.erased_at is null then
    new.cv_file_id := null; new.cv_file_name := null; new.cv_mime := null; new.cv_uploaded_at := null;
  end if;
  return new;
end $$;
drop trigger if exists t_cv_erase on profiles;
create trigger t_cv_erase before update of erased_at on profiles for each row execute function trg_cv_erase();
