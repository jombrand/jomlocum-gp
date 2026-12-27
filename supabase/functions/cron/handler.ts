// Scheduled jobs (pg_cron → pg_net → this function, header x-cron-secret).
//  ?job=tick  (*/15 min): expire listings, sync dirty cards (F5), flush alerts, delete temp bot replies, review prompts, admin watch (>15 min waits)
//  ?job=setup&phase=probe|bot|group: Telegram setup server-side (_shared/setup.ts)
//  ?job=daily (17:00 UTC = 01:00 MYT): APC expiry downgrade, events calendar refresh, event card sync
//  ?job=weekly (Mon 01:00 UTC = 09:00 MYT): jobs digest in group, stats DM to admins, resume stuck members (D-52); &preview=1 = admins only
//  ?job=backup (1st of month 18:00 UTC): public tables → gzipped JSON in private bucket "backups" (D-51)
import { expireJoins } from "../bot/members.ts";
import { runReportTick, opsDecide } from "../bot/reports.ts";
import { runBackfillMove } from "./backfill_move.ts";
import { runBackfillCards } from "./backfill_cards.ts";
import { resumeStuck } from "./resume_stuck.ts";
import { runBackup } from "./backup.ts";
import { runWeekly } from "./weekly.ts";
import { sendFillChecks } from "../_shared/fill.ts";
import { adminWatch } from "./admin_watch.ts";
import { type Ctx, syncCard, flushAlerts, syncEvent, refreshCalendar } from "../_shared/service.ts";
import { kb } from "../_shared/tg.ts";
import { esc } from "../_shared/card.ts";
import { json } from "../_shared/db.ts";
import { runSetup, type Phase } from "../_shared/setup.ts";
import { runSelftest } from "./selftest.ts";
import { ONBOARD_ANNOUNCE, ONBOARD_SHORT, INVITE, inviteWa } from "../_shared/copy.ts";

/** Owner 11 Dec: forwardable join invite → admins' DMs only (never the group). Telegram version with buttons + WhatsApp text. */
export async function sendInvite(ctx: Ctx) {
  const g = ctx.env.TG_GROUP_USERNAME, b = ctx.env.TG_BOT_USERNAME;
  const markup = kb([[{ text: "👉 Join GP LocumJom", url: `https://t.me/${g}` }], [{ text: "🔔 Job alerts by DM", url: `https://t.me/${b}?start=ob_invite` }]]);
  const sent: number[] = [];
  for (const a of ctx.env.TG_ADMIN_IDS) {
    const r = await ctx.tg.send(a, INVITE, { reply_markup: markup });
    if (r.ok) {
      sent.push(a);
      await ctx.tg.send(a, `📋 <b>WhatsApp version</b> (tap to copy):\n\n<pre>${esc(inviteWa(g, b))}</pre>`);
    }
  }
  return { invite_sent_to: sent.length };
}

/** D-37 onboarding announcement. Default = preview to admins' DMs only. Group post + pin needs confirm=yes (owner OK). Sent once. */
export async function announceOnboard(ctx: Ctx, confirm: boolean, variant: "full" | "short" = "full") {
  const action = variant === "short" ? "announce_onboard_short" : "announce_onboard";
  const text = variant === "short" ? ONBOARD_SHORT : ONBOARD_ANNOUNCE;
  const markup = kb([[{ text: "▶️ Start LocumJom", url: `https://t.me/${ctx.env.TG_BOT_USERNAME}?start=ob_${variant === "short" ? "short" : "announce"}` }],
    ...(variant === "short" ? [] : [[{ text: "🌐 Open web app", url: ctx.env.WEB_URL }]])]);
  if (!confirm) {
    const sent: number[] = [];
    for (const a of ctx.env.TG_ADMIN_IDS) { const r = await ctx.tg.send(a, `👀 <b>PREVIEW (not posted)</b>\n\n${text}`, { reply_markup: markup }); if (r.ok) sent.push(a); }
    return { preview_sent_to: sent.length };
  }
  const [done] = await ctx.sql`select 1 from audit_log where action = ${action} limit 1`;
  if (done) return { skipped: "already announced" };
  const r = await ctx.tg.send(ctx.env.TG_GROUP_ID, text, { reply_markup: markup });
  if (!r.ok || !r.result) return { error: r.description ?? "send failed" };
  if (variant === "short") {   // replace the older long announcement pin (General keeps: directory + this)
    for (const o of await ctx.sql`select entity_id from audit_log where action = 'announce_onboard'`)
      await ctx.tg.call("unpinChatMessage", { chat_id: ctx.env.TG_GROUP_ID, message_id: Number(o.entity_id) });
  }
  // pin WITH notification: Telegram alerts every member (the only "@all" Telegram offers)
  await ctx.tg.call("pinChatMessage", { chat_id: ctx.env.TG_GROUP_ID, message_id: r.result.message_id, disable_notification: false });
  await ctx.sql`insert into audit_log (actor, action, entity, entity_id) values ('cron', ${action}, 'tg_message', ${String(r.result.message_id)})`;
  return { announced: r.result.message_id };
}

export async function runTick(ctx: Ctx) {
  const [{ fn_expire_listings: expired }] = await ctx.sql`select fn_expire_listings()`;
  const dirty = await ctx.sql`select ref from listings where tg_message_id is not null and card_synced_at is null limit 100`;
  for (const d of dirty) await syncCard(ctx, d.ref);
  const alerts = await flushAlerts(ctx, 300);
  const joinsExpired = await expireJoins(ctx);
  try { await runReportTick(ctx); } catch (e) { console.error("report tick", e); }   // D-58: scheduled notices, reply deadlines, 12-month expiry
  // drafts the poster never finished: cancel after 48 h (no card exists, nothing to edit)
  await ctx.sql`update listings set status = 'cancelled' where status = 'draft' and created_at < now() - interval '48 hours'`;
  const trash = await ctx.sql`delete from tg_cleanup where delete_after < now() returning chat_id, message_id`;
  for (const t of trash) await ctx.tg.del(Number(t.chat_id), Number(t.message_id));
  // review prompts: accepted applications whose last slot date has passed
  const due = await ctx.sql`
    select a.id, l.ref, ap.tg_user_id ap_tg, ap.tg_started_bot ap_ok, po.tg_user_id po_tg, po.tg_started_bot po_ok
      from applications a join listings l on l.id = a.listing_id
      join profiles ap on ap.id = a.applicant_id join profiles po on po.id = l.poster_id
     where a.status = 'accepted' and a.review_prompted_at is null
       and coalesce((select max(slot_date) from listing_slots s where s.listing_id = l.id), (a.decided_at at time zone 'Asia/Kuala_Lumpur')::date + 7)
           < (now() at time zone 'Asia/Kuala_Lumpur')::date
     limit 50`;
  for (const a of due) {
    const stars = () => kb([[1, 2, 3, 4, 5].map((n) => ({ text: `${n}⭐`, data: `rv:${a.id}:${n}` })), [{ text: "🚩 Report a problem", data: `rp:s:${a.id}` }]]);
    if (a.ap_ok) await ctx.tg.send(Number(a.ap_tg), `How was your locum for <b>${a.ref}</b>? Rate the clinic:`, { reply_markup: stars() });
    if (a.po_ok) {   // F0007: poster can also record the outcome here (completed / no-show), not only on the web
      await ctx.tg.send(Number(a.po_tg), `Did the locum for <b>${a.ref}</b> work out?`, { reply_markup: kb([[{ text: "✅ Job completed", data: `jd:c:${a.id}` }, { text: "🚫 No-show", data: `jd:n:${a.id}` }]]) });
      await ctx.tg.send(Number(a.po_tg), `How was the locum for <b>${a.ref}</b>? Rate them:`, { reply_markup: stars() });
    }
    await ctx.sql`update applications set review_prompted_at = now() where id = ${a.id}`;
  }
  const { notified: admin_alerts } = await adminWatch(ctx);
  const fill = await sendFillChecks(ctx);
  return { fill, expired, synced: dirty.length, alerts, cleaned: trash.length, review_prompts: due.length, joins_expired: joinsExpired, admin_alerts };
}

export async function runDaily(ctx: Ctx) {
  const [{ fn_apc_expiry: apc }] = await ctx.sql`select fn_apc_expiry()`;
  const evs = await ctx.sql`select id from events where status in ('approved','cancelled') and card_synced_at is null limit 50`;
  for (const e of evs) await syncEvent(ctx, e.id);
  await refreshCalendar(ctx);
  return { apc_downgraded: apc, events_synced: evs.length };
}

export async function handleCron(ctx: Ctx, req: Request) {
  if (req.headers.get("x-cron-secret") !== ctx.env.CRON_SECRET) return new Response("forbidden", { status: 403 });
  const job = new URL(req.url).searchParams.get("job") ?? "tick";
  if (job === "selftest") return json(await runSelftest(ctx));
  if (job === "invite") return json(await sendInvite(ctx));
  if (job === "rfdecide") {   // ops: owner-decided restriction on a report (ref, days=7|30, category?, announce=feedback|general)
    const q = new URL(req.url).searchParams;
    const a = q.get("announce");
    return json(await opsDecide(ctx, q.get("ref") ?? "", { days: q.get("days") === "7" ? 7 : 30, category: q.get("category") ?? undefined, announce: a === "general" || a === "feedback" ? a : undefined }));
  }
  if (job === "fbreply") {   // ops: admin-style reply to a feedback item (member sees "Reply from LocumJom admin"); report=1 adds the 🚩 Report button
    const q = new URL(req.url).searchParams;
    const [f] = await ctx.sql`select id, ref, tg_user_id from feedback where ref = ${q.get("ref") ?? ""}`;
    if (!f || !q.get("text")) return json({ ok: false, error: "unknown ref or empty text" });
    const rows = [...(q.get("report") === "1" ? [[{ text: "🚩 Report a member", data: "rp:menu" }]] : []), [{ text: "💬 Write back", data: "fb:new" }]];
    const r = await ctx.tg.send(Number(f.tg_user_id), `💬 <b>Reply from LocumJom admin</b> · ${f.ref}\n\n${esc(q.get("text")!)}`, { reply_markup: kb(rows) });
    if (r.ok) await ctx.sql`update feedback set status = 'replied', replied_at = now() where id = ${f.id}`;
    return json({ ok: !!r.ok, error: r.description ?? null });
  }
  if (job === "announce_onboard") { const q = new URL(req.url).searchParams; return json(await announceOnboard(ctx, q.get("confirm") === "yes", q.get("v") === "short" ? "short" : "full")); }
  if (job === "backup") return json(await runBackup(ctx));
  if (job === "weekly") return json(await runWeekly(ctx, new URL(req.url).searchParams.get("preview") === "1"));
  if (job === "resume_stuck") return json(await resumeStuck(ctx));
  if (job === "backfill_cards") return json(await runBackfillCards(ctx));
  if (job === "backfill_move") return json(await runBackfillMove(ctx, 20, new URL(req.url).searchParams.get("deletes") !== "0"));
  if (job === "setup") {
    const q = new URL(req.url).searchParams;
    const base = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "");
    return json(await runSetup(ctx.tg, ctx.sql, { phase: (q.get("phase") ?? "probe") as Phase, groupId: ctx.env.TG_GROUP_ID,
      groupUsername: ctx.env.TG_GROUP_USERNAME, webhookUrl: `${base}/functions/v1/bot`, webhookSecret: ctx.env.TG_WEBHOOK_SECRET, webUrl: ctx.env.WEB_URL,
      existingTopics: Object.fromEntries([...q.entries()].filter(([k, v]) => k.startsWith("topic_") && /^\d+$/.test(v)).map(([k, v]) => [k.slice(6), Number(v)])),
      skip: (q.get("skip") ?? "").split(",").filter(Boolean),
      closeTopics: (q.get("close") ?? "").split(",").map((x) => /^(\d+)(?::(\w+))?$/.exec(x)).filter(Boolean)
        .map((m) => ({ id: Number(m![1]), to: m![2] ?? "events" })) }));   // close=485:locums,487:promos
  }
  return json(job === "daily" ? await runDaily(ctx) : await runTick(ctx));
}
