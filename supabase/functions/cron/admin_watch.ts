// Owner 8 Dec: every tick, anything waiting on an admin for > 15 min → admins get ONE DM per item
// D-52 (owner 9 Dec): admin DMs only for crucial / approval / review items. No "member stuck" or "post not finished" DMs:
// members reach the team via /feedback; stuck members get one automatic resume DM each Monday (weekly job).
// (deduped in admin_watch) with the same Approve/Reject buttons as /queue and /joins. Max 15 items per run; the rest come next tick.
import { type Ctx } from "../_shared/service.ts";
import { kb } from "../_shared/tg.ts";
import { deliverFeedback } from "../bot/feedback.ts";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));
const ago = (t: string | Date) => { const m = Math.round((Date.now() - new Date(t).getTime()) / 60000); return m < 120 ? `${m} min` : `${Math.round(m / 60)} h`; };
type Item = { kind: string; item: string; text: string; buttons?: { text: string; data?: string; url?: string }[] };

export async function adminWatch(ctx: Ctx): Promise<{ notified: number }> {
  if (!ctx.env.TG_ADMIN_IDS.length) return { notified: 0 };
  // feedback that reached no admin yet (e.g. no admin had pressed Start): retry every tick
  for (const f of await ctx.sql`select id from feedback where delivered_at is null and created_at > now() - interval '30 days' order by created_at limit 10`)
    if (!(await deliverFeedback(ctx, f.id))) break;
  const items: Item[] = [];
  for (const f of await ctx.sql`select id, ref, created_at from feedback where status = 'open' and delivered_at is not null and created_at < now() - interval '24 hours'`)
    items.push({ kind: "feedback", item: f.id, text: `💬 <b>Feedback ${f.ref} still unanswered</b> · ${ago(f.created_at)}`,
      buttons: [{ text: "↩️ Reply", data: `adm:fbr:${f.id}` }, { text: "✅ Close", data: `adm:fbc:${f.id}` }] });
  for (const j of await ctx.sql`select id, tg_user_id, score, reasons, created_at from join_requests where status = 'challenged' and created_at < now() - interval '15 minutes'`)
    items.push({ kind: "join", item: String(j.id), text: `🚪 <b>Join request held</b> · ${ago(j.created_at)}\n<a href="tg://user?id=${j.tg_user_id}">Open profile</a> · score ${j.score} (${esc(j.reasons.join(", "))})`,
      buttons: [{ text: "✅ Approve", data: `adm:jok:${j.id}` }, { text: "⛔ Decline", data: `adm:jno:${j.id}` }] });
  for (const l of await ctx.sql`select ref, updated_at from listings where status = 'pending_review' and updated_at < now() - interval '15 minutes'`)
    items.push({ kind: "listing", item: l.ref, text: `📝 <b>Post waiting for review</b> · ${l.ref} · ${ago(l.updated_at)}\nSend /queue to see the full card.`,
      buttons: [{ text: "✅ Approve", data: `adm:ok:${l.ref}` }, { text: "⛔ Reject", data: `adm:rej:${l.ref}` }] });
  for (const p of await ctx.sql`select id, ref, coalesce(topic, 'promos') topic, left(text, 300) body, created_at from promos where status = 'pending' and created_at < now() - interval '15 minutes'`)
    items.push({ kind: "promo", item: p.id, text: `${p.topic === "events" ? "📅 <b>Event" : "🛍 <b>Promo"} waiting for approval</b> · ${p.ref} · ${ago(p.created_at)}\n\n${esc(p.body)}`,
      buttons: [{ text: "✅ Approve", data: `adm:pok:${p.id}` }, { text: "⛔ Reject", data: `adm:prej:${p.id}` }] });
  for (const e of await ctx.sql`select id, ref, title, created_at from events where status = 'pending_review' and created_at < now() - interval '15 minutes'`)
    items.push({ kind: "event", item: e.id, text: `📅 <b>Event waiting for approval</b> · ${e.ref} · ${esc(e.title)} · ${ago(e.created_at)}`,
      buttons: [{ text: "✅ Approve", data: `adm:eok:${e.id}` }, { text: "⛔ Reject", data: `adm:erej:${e.id}` }] });
  for (const v of await ctx.sql`select v.id, v.kind, v.number, v.created_at, coalesce(p.display_name, o.name) who from verifications v
      left join profiles p on p.id = v.profile_id left join orgs o on o.id = v.org_id where v.status = 'pending' and v.created_at < now() - interval '15 minutes'`)
    items.push({ kind: "verification", item: v.id, text: `🪪 <b>Verification waiting</b> · ${esc(v.who ?? "?")} · ${esc(String(v.kind).toUpperCase())} ${esc(v.number)} · ${ago(v.created_at)}\nCheck against the official register first.`,
      buttons: [{ text: "✅ Verified", data: `adm:vok:${v.id}` }, { text: "⛔ Reject", data: `adm:vrej:${v.id}` }] });
  try {
    for (const c of await ctx.sql`select d.runid, j.jobname, left(d.return_message, 200) msg, d.start_time from cron.job_run_details d join cron.job j using (jobid)
        where d.status = 'failed' and d.start_time > now() - interval '1 day'`)
      items.push({ kind: "cron", item: String(c.runid), text: `⚠️ <b>Scheduled job failed</b> · ${esc(c.jobname)} · ${ago(c.start_time)} ago\n<code>${esc(c.msg)}</code>` });
  } catch { /* cron schema not visible (local tests) */ }

  if (!items.length) return { notified: 0 };
  const seen = new Set((await ctx.sql`select kind || '|' || item k from admin_watch`).map((r) => r.k));   // small: pruned at 30 days
  const fresh = items.filter((i) => !seen.has(`${i.kind}|${i.item}`)).slice(0, 15);
  let delivered = 0;
  for (const i of fresh) {
    let ok = false;
    for (const a of ctx.env.TG_ADMIN_IDS) ok = (await ctx.tg.send(a, i.text, i.buttons ? { reply_markup: kb([i.buttons]) } : {})).ok || ok;
    if (!ok) break;   // no admin reachable (never pressed Start on the bot) → keep everything for the next tick
    delivered++;
    await ctx.sql`insert into admin_watch (kind, item) values (${i.kind}, ${i.item}) on conflict do nothing`;
  }
  await ctx.sql`delete from admin_watch where notified_at < now() - interval '30 days'`;
  return { notified: delivered };
}
