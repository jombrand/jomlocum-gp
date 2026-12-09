-- Supabase only. We never use PostgREST / the anon key (D-25): only Edge Functions touch data via SUPABASE_DB_URL.
-- Supabase grants anon/authenticated EXECUTE on public functions and table privileges by default → revoke all.
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated, public;
alter default privileges in schema public revoke all on tables    from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated, public;
