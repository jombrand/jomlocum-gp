// D-52 locum fill check (owner 9 Dec). Locum vacancies only, posters who started the bot, one DM per listing per kind.
//  · check  — still open, next date within 2 days, no accepted applicant: "Filled?"  → Yes via LocumJom / Yes elsewhere / Still looking
//  · survey — all dates passed (last 14 days), no accepted applicant: "Did you get a locum?" → LocumJom / outside / didn't find one
//  "outside" / "none" → optional one-line "what would have helped?" (stored on the listing, read in weekly stats).
import { type Ctx, fmtDay, setListingStatus } from "./service.ts";
import { kb } from "./tg.ts";

const MYT_TODAY = "(now() at time zone 'Asia/Kuala_Lumpur')::date";

export async function sendFillChecks(ctx: Ctx, limit = 20) {
  const hour = new Date((ctx.now?.() ?? new Date()).getTime() + 8 * 3600e3).getUTCHours();
  if (hour < 9 || hour >= 21) return { checks: 0, surveys: 0 };   // DMs only in MYT daytime
  const checks = await ctx.sql`
    select l.id, l.ref, p.tg_user_id, min(s.slot_date)::text next_day from listings l
      join profiles p on p.id = l.poster_id join listing_slots s on s.listing_id = l.id
     where l.kind = 'locum_vacancy' and l.status = 'open' and l.fill_check_at is null and p.tg_started_bot and p.banned_at is null and p.erased_at is null
       and l.posted_at < now() - interval '24 hours'
       and s.slot_date >= ${ctx.sql.unsafe(MYT_TODAY)}
       and not exists (select 1 from applications a where a.listing_id = l.id and a.status = 'accepted')
     group by l.id, l.ref, p.tg_user_id
    having min(s.slot_date) <= ${ctx.sql.unsafe(MYT_TODAY)} + 2
     limit ${limit}`;
  for (const c of checks) {
    await ctx.tg.send(Number(c.tg_user_id), `🩺 Quick check on <b>${c.ref}</b> (next date ${fmtDay(c.next_day)}): have you found a locum?`, {
      reply_markup: kb([[{ text: "✅ Yes, via LocumJom", data: `fc:j:${c.ref}` }], [{ text: "✅ Yes, found elsewhere", data: `fc:o:${c.ref}` }],
        [{ text: "⏳ Still looking", data: `fc:s:${c.ref}` }]]) });
    await ctx.sql`update listings set fill_check_at = now() where id = ${c.id}`;
  }
  const surveys = await ctx.sql`
    select l.id, l.ref, p.tg_user_id from listings l join profiles p on p.id = l.poster_id
     where l.kind = 'locum_vacancy' and l.status in ('open','expired','filled') and l.fill_survey_at is null and l.fill_source is null
       and p.tg_started_bot and p.banned_at is null and p.erased_at is null and l.posted_at is not null
       and not exists (select 1 from applications a where a.listing_id = l.id and a.status = 'accepted')
       and (select max(slot_date) from listing_slots s where s.listing_id = l.id) between ${ctx.sql.unsafe(MYT_TODAY)} - 14 and ${ctx.sql.unsafe(MYT_TODAY)} - 1
     limit ${limit}`;
  for (const s of surveys) {
    await ctx.tg.send(Number(s.tg_user_id), `🩺 Your locum dates for <b>${s.ref}</b> have passed. Did you get a locum?\n<i>One tap, it helps us improve LocumJom.</i>`, {
      reply_markup: kb([[{ text: "✅ Yes, through LocumJom", data: `fs:j:${s.ref}` }], [{ text: "🔁 Yes, from outside", data: `fs:o:${s.ref}` }],
        [{ text: "❌ No, didn't find one", data: `fs:n:${s.ref}` }]]) });
    await ctx.sql`update listings set fill_survey_at = now() where id = ${s.id}`;
  }
  return { checks: checks.length, surveys: surveys.length };
}

/** Button answer. Returns the follow-up ref if we should ask "what would have helped?". */
export async function onFillAnswer(ctx: Ctx, profileId: string, kind: "fc" | "fs", pick: string, ref: string): Promise<{ text: string; askWhy: boolean; markup?: unknown }> {
  const [l] = await ctx.sql`select id, status from listings where ref = ${ref} and poster_id = ${profileId}`;
  if (!l) return { text: "That post isn't yours or no longer exists.", askWhy: false };
  if (kind === "fc" && pick === "s") return { text: `👍 ${ref} stays open. Good luck! Mark it filled any time from /my.`, askWhy: false };
  let source = pick === "j" ? "jomlocum" : pick === "o" ? "outside" : "none";
  // F0007: "via LocumJom" must point at a real applicant, otherwise the job can never be completed or rated.
  if (source === "jomlocum") {
    const [hit] = await ctx.sql`select count(*) filter (where status in ('accepted','completed'))::int hired, count(*) filter (where status in ('applied','shortlisted'))::int waiting from applications where listing_id = ${l.id}`;
    if (!hit.hired) {
      if (hit.waiting) {
        const who = await ctx.sql`select a.id, pr.display_name from applications a join profiles pr on pr.id = a.applicant_id where a.listing_id = ${l.id} and a.status in ('applied','shortlisted') order by a.created_at limit 8`;
        return { text: `Who did you hire for <b>${ref}</b>? Tap their name so the job can be completed and rated.`, askWhy: false,
          markup: kb([...who.map((w) => [{ text: `✅ ${String(w.display_name ?? "Applicant").slice(0, 40)}`, data: `acc:${w.id}` }]), [{ text: "🔁 Found elsewhere", data: `${kind}:o:${ref}` }]]) };
      }
      source = "outside";   // nobody applied through LocumJom: record honestly
      const head = kind === "fc" && l.status === "open" ? `🔴 ${ref} marked filled. ` : "";
      await ctx.sql`update listings set fill_source = ${source}, fill_answered_at = now() where id = ${l.id}`;
      if (kind === "fc" && l.status === "open") await setListingStatus(ctx, ref, profileId, "filled");
      return { text: `${head}Nobody applied for ${ref} through LocumJom, so it is recorded as found elsewhere. Ask your locum to tap Apply on the card next time: then you can mark the job completed and rate them.`, askWhy: false };
    }
  }
  await ctx.sql`update listings set fill_source = ${source}, fill_answered_at = now() where id = ${l.id}`;
  if (kind === "fc" && l.status === "open") await setListingStatus(ctx, ref, profileId, "filled");
  const head = kind === "fc" ? `🔴 ${ref} marked filled and the card was updated.` : "🙏 Thanks!";
  if (source === "jomlocum") return { text: `${head} Glad LocumJom helped.`, askWhy: false };
  return { text: `${head}\n\nOne quick question (optional): what would have helped you find a locum here? Just type a short reply, or ignore this.`, askWhy: true };
}

export async function saveFillNote(ctx: Ctx, profileId: string, ref: string, note: string) {
  await ctx.sql`update listings set fill_note = ${note.slice(0, 500)} where ref = ${ref} and poster_id = ${profileId}`;
}
