-- D-50: locum listings need at least one date to go live; hiring ads may have none.
create or replace function fn_publish_listing(p_id uuid) returns listings language plpgsql as $$
declare l listings; last_day date;
begin
  select max(slot_date) into last_day from listing_slots where listing_id = p_id;
  -- D-50: locum posts must have date(s); hiring (permanent) and availability may have none
  if last_day is null and exists (select 1 from listings where id = p_id and kind = 'locum_vacancy') then
    raise exception 'Please add the date(s) for this locum job.' using errcode='P0001'; end if;
  update listings set status = 'open', posted_at = now(), missing_fields = '{}',
         expires_at = case when kind = 'permanent' or last_day is null then now() + interval '30 days'
                           else ((last_day + 1)::timestamp at time zone 'Asia/Kuala_Lumpur') end
   where id = p_id and status in ('draft','pending_review')
   returning * into l;
  if l.id is null then raise exception 'Listing not publishable.' using errcode='P0001'; end if;
  perform fn_enqueue_alerts(l.id);
  return l;
end $$;
