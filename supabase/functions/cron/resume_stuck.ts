// D-42 (weekly since D-52, Mon 09:00 MYT): people who got stuck mid-flow before the friction fixes get ONE "continue" DM (they started the bot themselves).
// Skips anyone who said "Not now" to the privacy notice, and listings that are no longer open. Clears their stale step.
import type { Ctx } from "../_shared/service.ts";
import { kb } from "../_shared/tg.ts";

export async function resumeStuck(ctx: Ctx) {
  const rows = await ctx.sql`
    select s.tg_user_id, s.step, s.data, p.id pid,
           (select granted from consent_current c where c.profile_id = p.id and c.purpose = 'platform_use') consent
      from bot_state s join profiles p on p.tg_user_id = s.tg_user_id
     where p.tg_started_bot and p.banned_at is null and p.erased_at is null and s.updated_at < now() - interval '30 minutes'`;
  let sent = 0;
  const bot = ctx.env.TG_BOT_USERNAME;
  for (const r of rows) {
    if (r.consent === false) continue;
    const payload: string | undefined = r.step === "pending" ? r.data?.payload : (["need_phone", "apc", "ca_exp"].includes(r.step) && r.data?.ref) ? `apply_${r.data.ref}` : undefined;
    if (!payload) continue;
    const ref = /^(?:apply|fin|mg)_(\w+)$/.exec(payload)?.[1];
    if (ref) {
      const [l] = await ctx.sql`select status from listings where ref = ${ref}`;
      if (!l || (payload.startsWith("apply_") ? l.status !== "open" : !["draft", "open"].includes(l.status))) continue;
    }
    const text = payload.startsWith("apply_") ? `👋 Your application for <b>${ref}</b> wasn't sent yet. It takes a minute. Tap to finish:`
      : payload.startsWith("fin_") ? `👋 Your post <b>${ref}</b> needs one more detail before it goes live. Tap to finish:`
      : "👋 You're one tap away from job alerts and one-tap applying. Tap to finish setting up:";
    const label = payload.startsWith("apply_") ? "✋ Finish applying" : payload.startsWith("fin_") ? "✍️ Finish my post" : "▶️ Continue";
    const res = await ctx.tg.send(Number(r.tg_user_id), text, { reply_markup: kb([[{ text: label, url: `https://t.me/${bot}?start=${payload}` }]]) });
    if (res.ok) sent++;
    await ctx.sql`delete from bot_state where tg_user_id = ${r.tg_user_id}`;
  }
  return { candidates: rows.length, sent };
}
