-- Hardening (audit 27 Dec): the app talks to Postgres only through the service connection, never through PostgREST.
-- Functions are executable by PUBLIC by default → anon / authenticated could call them over /rest/v1/rpc.
-- Revoke from every client role on all current functions, and on any created later.
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on all functions in schema public from %I', r);
      execute format('alter default privileges in schema public revoke execute on functions from %I', r);
    end if;
  end loop;
end $$;
revoke execute on all functions in schema public from public;
alter default privileges in schema public revoke execute on functions from public;
