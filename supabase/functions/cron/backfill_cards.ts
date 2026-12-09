// D-41 one-off: turn backfilled member posts (table backfill_cards) into standard cards, ~15 per run (Telegram ≈20 msg/min/group).
// Same pipeline as live intake (moderateListing → findDuplicate → createListing → publish) with these differences:
//  · silent sends (no 317 notifications) · no job alerts for these old posts · no DMs / admin review pings
//  · only complete + approved posts become cards; review / incomplete / rejected are recorded and skipped.
import { type Ctx, upsertTgProfile, findDuplicate, createListing, syncCard, logModeration, hasConsent, recordConsent } from "../_shared/service.ts";
import { moderateListing } from "../_shared/moderate.ts";
import { NOTICE_VERSION } from "../_shared/copy.ts";

const HINT: Record<string, { kindHint: "locum_vacancy" | "permanent" | "available"; roleHint?: "doctor" | "ca" | "ma" }> = {
  doctor: { kindHint: "locum_vacancy", roleHint: "doctor" }, ca: { kindHint: "locum_vacancy", roleHint: "ca" },
  hiring: { kindHint: "permanent" }, locums: { kindHint: "available" },
};

const isPast = (slots: { date: string }[], now: Date) => {
  const today = new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10);   // MYT
  return slots.length > 0 && slots.every((x) => x.date < today);
};

// old posts: keep only upcoming dates (cards must not list days that already passed; dup check uses the same view)
const upcoming = <T extends { slots?: { date: string }[] }>(x: T, now: Date): T => {
  const today = new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
  return { ...x, slots: (x.slots ?? []).filter((d) => d.date >= today) };
};

export async function runBackfillCards(ctx: Ctx, perRun = 15) {
  const now = ctx.now?.() ?? new Date();
  const rows = await ctx.sql`select * from backfill_cards where done_at is null order by posted_at, msg_id limit ${perRun}`;
  const tally: Record<string, number> = {};
  for (const r of rows) {
    let result = "error", ref: string | null = null;
    try {
      const m = await moderateListing(r.body, { now, model: "rules", ...HINT[r.topic] });
      const p = await upsertTgProfile(ctx, { id: Number(r.sender_tg), first_name: r.sender_name ?? undefined }, false);
      await logModeration(ctx, { type: "listing", tgUserId: Number(r.sender_tg) }, r.body, m, false);
      if (m.decision === "reject") result = `reject:${m.code}`;
      else if (m.missing.length) result = "incomplete";
      else if (m.decision === "review") result = "review";
      else if (isPast(m.extracted.slots ?? [], now)) result = "past";
      else if (await findDuplicate(ctx, p.id, upcoming(m.extracted, now))) result = "dup";
      else {
        if (!(await hasConsent(ctx, p.id))) await recordConsent(ctx, p.id, "platform_use", true, "telegram", NOTICE_VERSION, "conduct");
        const l = await createListing(ctx, p.id, upcoming(m.extracted, now), { source: "telegram", raw: r.body, status: "draft", missing: [] });
        await ctx.sql`select fn_publish_listing(${l.id})`;
        await ctx.sql`update alert_deliveries set status = 'skipped' where listing_id = ${l.id} and status = 'queued'`;   // old posts: no alerts
        await syncCard(ctx, l.ref, { silent: true });
        result = "published"; ref = l.ref;
      }
    } catch (e) { result = `error:${String((e as Error).message).slice(0, 80)}`; }
    await ctx.sql`update backfill_cards set done_at = now(), result = ${result}, ref = ${ref} where msg_id = ${r.msg_id}`;
    const k = result.split(":")[0]; tally[k] = (tally[k] ?? 0) + 1;
  }
  const [left] = await ctx.sql`select count(*)::int n from backfill_cards where done_at is null`;
  return { processed: rows.length, ...tally, remaining: left.n } as Record<string, number>;
}
