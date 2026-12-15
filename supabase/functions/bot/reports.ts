// D-58 (owner 15 Dec): two-way member reports. Job poster ↔ applicant (only people with an application between them can report).
//   Report → 💬 Feedback pipeline (feedback.kind = 'report') + risk_flags row → admin DM with due-diligence buttons:
//   💬 Ask for reply (24 h right of reply) · ⛔ Ban now · 🔇 Restrict 7/30 d · ❌ Dismiss · ↩️ Reply to reporter
//   After Ban / Restrict: 📢 Announce → preview → 🕒 post in 24 h (subject told, may reply) or 📣 post now (admin's call).
//   Public notice = fixed template in the 💬 Feedback & Support topic (no free text), auto-removed after 12 months or on appeal.
// Defamation Act 1957: notice only for confirmed cases, factual wording, right of reply offered first (unless admin posts now).
import { esc } from "../_shared/card.ts";
import { kb } from "../_shared/tg.ts";
import { prefilter } from "../_shared/moderate.ts";
import { type Ctx, type Profile, audit, fmtDay, topic } from "../_shared/service.ts";
import { ban, mute } from "./members.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

const CAT_LABEL: Record<string, string> = {
  no_show: "No-show", late_payment: "Did not pay / paid late", misrepresentation: "False information / advertising", harassment: "Abusive conduct", other: "Other",
};
export const CODE_CAT: Record<string, string> = { ns: "no_show", lp: "late_payment", mr: "misrepresentation", hr: "harassment", ot: "other" };
const reasonsFor = (role: "poster" | "applicant") => role === "poster"
  ? [["ns", "🚫 No-show"], ["mr", "📝 False information (APC / experience)"], ["hr", "😡 Rude or abusive"], ["ot", "❓ Other"]]
  : [["lp", "💸 Did not pay / paid late"], ["mr", "📢 False advertising (rate, hours, place)"], ["hr", "😡 Rude or abusive"], ["ot", "❓ Other"]];
const publicReason = (cat: string, subjectIsPoster: boolean) => ({
  no_show: "a no-show", late_payment: "late or non-payment to a locum",
  misrepresentation: subjectIsPoster ? "a misleading job advertisement" : "false information given to a clinic",
  harassment: "abusive conduct", other: "a breach of the group rules",
} as Record<string, string>)[cat] ?? "a breach of the group rules";

const setStep = (ctx: Ctx, tg: number, step: string, data: unknown) =>
  ctx.sql`insert into bot_state (tg_user_id, step, data) values (${tg}, ${step}, ${ctx.sql.json(data as never)})
          on conflict (tg_user_id) do update set step = excluded.step, data = excluded.data, updated_at = now()`;

/** The two parties of an application, and which one `profileId` is. */
async function relation(ctx: Ctx, profileId: string, appId: string) {
  const [r] = await ctx.sql`select a.id app_id, a.applicant_id, l.id listing_id, l.poster_id, l.ref from applications a join listings l on l.id = a.listing_id where a.id = ${appId}`;
  if (!r) return null;
  const role = profileId === r.poster_id ? "poster" : profileId === r.applicant_id ? "applicant" : null;
  if (!role) return null;
  return { ref: r.ref as string, listing_id: r.listing_id as string, app_id: r.app_id as string, role: role as "poster" | "applicant", subjectId: (role === "poster" ? r.applicant_id : r.poster_id) as string };
}

// ───────── member side ─────────

/** /report: list recent jobs the member was part of (as poster or applicant). */
export async function reportStart(ctx: Ctx, p: Profile, editChat?: { chat: number; mid: number }) {
  const tgId = Number(p.tg_user_id);
  const rows = await ctx.sql`
    select a.id, l.ref, case when l.poster_id = ${p.id} then ap.display_name else po.display_name end other_name
      from applications a join listings l on l.id = a.listing_id
      join profiles ap on ap.id = a.applicant_id join profiles po on po.id = l.poster_id
     where (a.applicant_id = ${p.id} or l.poster_id = ${p.id}) and a.created_at > now() - interval '120 days'
     order by a.created_at desc limit 8`;
  if (!rows.length) return void await ctx.tg.send(tgId, "No recent jobs to report on. You can report someone only after an application between you. For anything else, use /feedback.");
  const text = "🚩 <b>Report a problem</b>\nWhich job and person is it about?\n<i>Reports go privately to the admins. Facts only, please.</i>";
  const markup = kb([...rows.map((r) => [{ text: `${r.ref} · ${String(r.other_name ?? "Member").slice(0, 28)}`, data: `rp:s:${r.id}` }]), [{ text: "✖ Cancel", data: "rp:x" }]]);
  if (editChat) await ctx.tg.edit(editChat.chat, editChat.mid, text, { reply_markup: markup });
  else await ctx.tg.send(tgId, text, { reply_markup: markup });
}

/** rp:s:<app> pick job · rp:r:<app>:<code> pick reason · rp:ans:<report> subject wants to reply · rp:x cancel */
export async function onReportCallback(ctx: Ctx, p: Profile, cq: Any, parts: string[]) {
  const tgId = Number(p.tg_user_id), mid = cq.message?.message_id;
  const [, kind, id, code] = parts;
  if (kind === "menu") return await reportStart(ctx, p);
  if (kind === "x") { await ctx.sql`delete from bot_state where tg_user_id = ${tgId} and step in ('report', 'rf_reply')`; return void await ctx.tg.edit(tgId, mid, "Cancelled."); }
  if (kind === "s") {
    const rel = await relation(ctx, p.id, id);
    if (!rel) return void await ctx.tg.send(tgId, "You can report only a person you had an application with.");
    const rows = reasonsFor(rel.role).map(([c, label]) => [{ text: label, data: `rp:r:${id}:${c}` }]);
    return void await ctx.tg.edit(tgId, mid, `🚩 Report about job <b>${rel.ref}</b>. What happened?`, { reply_markup: kb([...rows, [{ text: "✖ Cancel", data: "rp:x" }]]) });
  }
  if (kind === "r") {
    const rel = await relation(ctx, p.id, id);
    if (!rel || !CODE_CAT[code]) return void await ctx.tg.send(tgId, "You can report only a person you had an application with.");
    await setStep(ctx, tgId, "report", { appId: id, cat: CODE_CAT[code] });
    return void await ctx.tg.edit(tgId, mid, `🚩 <b>${CAT_LABEL[CODE_CAT[code]]}</b> · job ${rel.ref}\n\nDescribe what happened: dates, what was agreed, what went wrong. Facts only. No patient details. A screenshot is welcome (send it with a caption).\n\n/cancel to stop.`);
  }
  if (kind === "ans") {   // subject exercises the right of reply
    const [rf] = await ctx.sql`select ref, status, reply_text from risk_flags where id = ${id} and subject_profile_id = ${p.id}`;
    if (!rf || rf.reply_text || rf.status === "dismissed") return void await ctx.tg.send(tgId, "This report is closed or you have already replied.");
    await setStep(ctx, tgId, "rf_reply", { id });
    return void await ctx.tg.send(tgId, `✍️ Type your reply to report <b>${rf.ref}</b>: your side, with dates and facts. It goes to the admins only. /cancel to stop.`);
  }
}

/** Text from a member in step 'report' (new report) or 'rf_reply' (subject's reply). */
export async function onReportStep(ctx: Ctx, p: Profile, msg: Any, st: { step: string; data: Any }) {
  const tgId = Number(p.tg_user_id);
  const text: string = (msg.text ?? msg.caption ?? "").slice(0, 2000);
  const photo: string | null = msg.photo?.length ? msg.photo[msg.photo.length - 1].file_id : msg.document?.file_id ?? null;
  if (!text.trim() && !photo) return void await ctx.tg.send(tgId, "Please type your message (a screenshot is welcome too).");
  if (text && prefilter(text).hardReject === "R4") return void await ctx.tg.send(tgId, "Please remove patient details or IC numbers and send again. /cancel to stop.");

  if (st.step === "rf_reply") {
    const [rf] = await ctx.sql`update risk_flags set reply_text = ${text || "(screenshot only)"}, replied_at = now(),
          notice_hold = (notice_due_at is not null and announced_at is null)
        where id = ${st.data.id} and subject_profile_id = ${p.id} and reply_text is null returning id, ref`;
    await ctx.sql`delete from bot_state where tg_user_id = ${tgId}`;
    if (!rf) return void await ctx.tg.send(tgId, "This report is closed or you have already replied.");
    await ctx.tg.send(tgId, `✅ Your reply to <b>${rf.ref}</b> was passed to the admins. Thank you.`);
    return await sendAdminDm(ctx, rf.id, "↩️ <b>Reply received</b> from the person reported.");
  }

  // new report
  const r = await submitReport(ctx, p, st.data.appId, st.data.cat, text, photo);
  await ctx.sql`delete from bot_state where tg_user_id = ${tgId}`;
  await ctx.tg.send(tgId, r.ok ? `🚩 Report <b>${r.ref}</b> sent privately to the admins. We review every report, and the other person may be asked for their side. We'll message you here. Thank you for helping keep the group safe.` : r.msg);
}

/** Shared by the bot and the web API. cat = category (no_show | late_payment | …). */
export async function submitReport(ctx: Ctx, p: Profile, appId: string, cat: string, text: string, photo: string | null = null):
    Promise<{ ok: true; ref: string } | { ok: false; msg: string }> {
  if (!Object.values(CODE_CAT).includes(cat)) return { ok: false, msg: "Unknown report type." };
  if (!text.trim() && !photo) return { ok: false, msg: "Please describe what happened." };
  if (text && prefilter(text).hardReject === "R4") return { ok: false, msg: "Please remove patient details or IC numbers and send again." };
  const rel = await relation(ctx, p.id, appId);
  if (!rel) return { ok: false, msg: "You can report only a person you had an application with." };
  const [{ n }] = await ctx.sql`select count(*)::int n from risk_flags where reporter_id = ${p.id} and created_at > now() - interval '30 days'`;
  if (n >= 5) return { ok: false, msg: "You have sent several reports this month. Please use /feedback for anything else." };
  const [f] = await ctx.sql`insert into feedback (profile_id, tg_user_id, text, photo_file_id, kind) values (${p.id}, ${p.tg_user_id}, ${text.slice(0, 2000) || null}, ${photo}, 'report') returning id`;
  const [rf] = await ctx.sql`insert into risk_flags (subject_profile_id, reporter_id, category, evidence, listing_id, application_id, feedback_id)
      values (${rel.subjectId}, ${p.id}, ${cat}, ${text.slice(0, 2000) || "(screenshot only)"}, ${rel.listing_id}, ${rel.app_id}, ${f.id})
      on conflict do nothing returning id, ref`;
  if (!rf) { await ctx.sql`delete from feedback where id = ${f.id}`; return { ok: false, msg: "You have already reported this person for this job. The admins have it." }; }
  await audit(ctx, p.id, "report", "risk_flag", rf.id, { category: cat, role: rel.role });
  await deliverReportDm(ctx, f.id);
  return { ok: true, ref: rf.ref as string };
}

// ───────── admin side ─────────

/** Builds the admin DM for a report (text + buttons depend on its state). */
async function reportDm(ctx: Ctx, rfId: string, note?: string): Promise<{ text: string; markup: unknown } | null> {
  const [rf] = await ctx.sql`
    select rf.*, rep.display_name rep_name, rep.tg_username rep_user, sub.display_name sub_name, sub.tg_username sub_user, sub.tg_user_id sub_tg,
           sub.strikes sub_strikes, sub.restricted_until sub_restricted, l.ref l_ref, l.clinic_name, l.poster_id, a.status app_status,
           (select min(slot_date)::text from listing_slots s where s.listing_id = l.id) first_date,
           (select count(*)::int from risk_flags x where x.subject_profile_id = rf.subject_profile_id and x.id <> rf.id) prior
      from risk_flags rf join profiles rep on rep.id = rf.reporter_id join profiles sub on sub.id = rf.subject_profile_id
      left join listings l on l.id = rf.listing_id left join applications a on a.id = rf.application_id where rf.id = ${rfId}`;
  if (!rf) return null;
  const who = (n: string | null, u: string | null) => `${esc(n ?? "Member")}${u ? ` @${esc(u)}` : ""}`;
  const reporterRole = rf.reporter_id === rf.poster_id ? "job poster" : "applicant";
  const lines = [`🚩 <b>Report ${rf.ref}</b> · ${CAT_LABEL[rf.category]}`, note ?? "",
    `Job <b>${rf.l_ref ?? "?"}</b>${rf.clinic_name ? ` · ${esc(rf.clinic_name)}` : ""}${rf.first_date ? ` · ${fmtDay(rf.first_date)}` : ""} · application: ${rf.app_status ?? "?"}`,
    `Reporter: ${who(rf.rep_name, rf.rep_user)} (${reporterRole})`,
    `About: ${who(rf.sub_name, rf.sub_user)} · <code>${rf.sub_tg}</code> · strikes ${rf.sub_strikes} · other reports ${rf.prior}`, "",
    `<i>“${esc(String(rf.evidence).slice(0, 1200))}”</i>`].filter((x) => x !== "");
  if (rf.reply_text) lines.push("", `↩️ <b>Their reply:</b> <i>“${esc(String(rf.reply_text).slice(0, 800))}”</i>`);
  else if (rf.reply_requested_at) lines.push("", `⏳ Reply requested, due ${new Date(rf.reply_due_at).toISOString().slice(0, 16).replace("T", " ")} UTC`);
  const status = rf.status === "upheld" ? `✅ Upheld: ${rf.outcome}${rf.outcome === "restricted" && rf.sub_restricted ? ` until ${new Date(rf.sub_restricted).toISOString().slice(0, 10)}` : ""}`
    : rf.status === "dismissed" ? "❌ Dismissed" : "🟡 Open";
  lines.push("", status);
  if (rf.announced_at) lines.push(rf.notice_removed_at ? "📢 Notice posted, then removed." : "📢 Notice posted in 💬 Feedback & Support.");
  else if (rf.notice_due_at) lines.push(rf.notice_hold ? "📢 Notice ON HOLD: they replied. Decide below." : `📢 Notice scheduled for ${new Date(rf.notice_due_at).toISOString().slice(0, 16).replace("T", " ")} UTC.`);
  const rows: { text: string; data: string }[][] = [];
  if (["open", "reply_requested"].includes(rf.status)) {
    if (rf.status === "open") rows.push([{ text: "💬 Ask for reply (24 h)", data: `adm:rfq:${rfId}` }]);
    rows.push([{ text: "⛔ Ban now", data: `adm:rfb:${rfId}` }, { text: "🔇 Restrict 7 d", data: `adm:rfr7:${rfId}` }, { text: "🔇 30 d", data: `adm:rfr30:${rfId}` }]);
    rows.push([{ text: "❌ Dismiss", data: `adm:rfd:${rfId}` }, ...(rf.feedback_id ? [{ text: "↩️ Reply to reporter", data: `adm:fbr:${rf.feedback_id}` }] : [])]);
  } else if (rf.status === "upheld") {
    if (!rf.announced_at && !rf.notice_due_at) rows.push([{ text: "📢 Announce…", data: `adm:rfa:${rfId}` }]);
    if (!rf.announced_at && rf.notice_due_at) rows.push([{ text: "📣 Post now", data: `adm:rfn:${rfId}` }, { text: "✖ Cancel notice", data: `adm:rfc:${rfId}` }]);
    if (rf.announced_at && !rf.notice_removed_at) rows.push([{ text: "🗑 Remove notice", data: `adm:rfx:${rfId}` }]);
    if (rf.outcome === "restricted" && rf.sub_restricted && new Date(rf.sub_restricted) > new Date()) rows.push([{ text: "✅ Lift restriction", data: `adm:rfl:${rfId}` }]);
  }
  return { text: lines.join("\n"), markup: rows.length ? kb(rows) : undefined };
}

async function sendAdminDm(ctx: Ctx, rfId: string, note?: string): Promise<boolean> {
  const d = await reportDm(ctx, rfId, note);
  if (!d) return false;
  let ok = false;
  for (const a of ctx.env.TG_ADMIN_IDS) ok = (await ctx.tg.send(a, d.text, d.markup ? { reply_markup: d.markup } : {})).ok || ok;
  return ok;
}

/** Called from deliverFeedback for feedback.kind = 'report'. True if at least one admin received it. */
export async function deliverReportDm(ctx: Ctx, feedbackId: string): Promise<boolean> {
  const [rf] = await ctx.sql`select id from risk_flags where feedback_id = ${feedbackId}`;
  const [f] = await ctx.sql`select photo_file_id from feedback where id = ${feedbackId}`;
  if (!rf) return false;
  const ok = await sendAdminDm(ctx, rf.id);
  if (ok) {
    await ctx.sql`update feedback set delivered_at = now() where id = ${feedbackId}`;
    if (f?.photo_file_id) for (const a of ctx.env.TG_ADMIN_IDS) {   // evidence screenshot follows the report
      const r = await ctx.tg.call("sendPhoto", { chat_id: a, photo: f.photo_file_id, caption: "📎 Screenshot from the reporter" });
      if (!r.ok) await ctx.tg.call("sendDocument", { chat_id: a, document: f.photo_file_id, caption: "📎 File from the reporter" });
    }
  }
  return ok;
}

async function composeNotice(ctx: Ctx, rfId: string): Promise<string | null> {
  const [rf] = await ctx.sql`
    select rf.category, rf.outcome, rf.reporter_id, sub.display_name sub_name, sub.restricted_until, l.ref, l.clinic_name, l.poster_id,
           (select min(slot_date)::text from listing_slots s where s.listing_id = l.id) first_date
      from risk_flags rf join profiles sub on sub.id = rf.subject_profile_id left join listings l on l.id = rf.listing_id where rf.id = ${rfId}`;
  if (!rf || !["banned", "restricted"].includes(rf.outcome)) return null;
  const subjectIsPoster = rf.poster_id && rf.poster_id !== rf.reporter_id;
  const name = `<b>${esc(rf.sub_name ?? "A member")}</b>${subjectIsPoster && rf.clinic_name ? ` (${esc(rf.clinic_name)})` : ""}`;
  const action = rf.outcome === "banned" ? "has been banned from GP LocumJom" : `has been restricted on GP LocumJom until ${new Date(rf.restricted_until).toISOString().slice(0, 10)}`;
  return `⚠️ <b>Community notice</b>\n\n${name} ${action}.\nReason: ${publicReason(rf.category, !!subjectIsPoster)}${rf.ref ? `, job ${rf.ref}` : ""}${rf.first_date ? ` (${fmtDay(rf.first_date)})` : ""}.\nReported by ${rf.poster_id === rf.reporter_id ? "the job poster" : "an applicant"}; confirmed by admins after review.\n\n<i>Disagree? Appeal through 💬 Feedback &amp; Support.</i>`;
}

/** Posts the stored/composed notice in the 💬 Feedback & Support topic (silent). */
async function postNotice(ctx: Ctx, rfId: string, actor: string, where: "feedback" | "general" = "feedback"): Promise<boolean> {
  const [rf] = await ctx.sql`select notice_text from risk_flags where id = ${rfId} and announced_at is null and notice_removed_at is null and outcome in ('banned', 'restricted')`;
  if (!rf) return false;
  const text = rf.notice_text ?? await composeNotice(ctx, rfId);
  if (!text) return false;
  const t = where === "general" ? undefined : await topic(ctx, "feedback");   // General topic = no thread id
  const r = await ctx.tg.send(t?.chat_id ?? ctx.env.TG_GROUP_ID, text, { message_thread_id: t?.thread_id, disable_notification: true });
  if (!r.ok || !r.result) return false;
  await ctx.sql`update risk_flags set notice_text = ${text}, notice_tg_message_id = ${r.result.message_id}, announced_at = now(), notice_due_at = null, notice_hold = false where id = ${rfId}`;
  await audit(ctx, actor, "report_notice", "risk_flag", rfId);
  return true;
}

async function editAdmin(ctx: Ctx, cq: Any, rfId: string, note?: string) {
  const d = await reportDm(ctx, rfId, note);
  if (d) await ctx.tg.edit(cq.message.chat.id, cq.message.message_id, d.text, d.markup ? { reply_markup: d.markup } : {});
}

const DM = async (ctx: Ctx, tg: unknown, started: boolean | null | undefined, text: string, markup?: unknown) => {
  if (!tg || !started) return false;
  return (await ctx.tg.send(Number(tg), text, markup ? { reply_markup: markup } : {})).ok;
};

/** adm:rf* callbacks. Returns true if handled. */
export async function onReportAdmin(ctx: Ctx, adminId: number, cq: Any, action: string, id: string): Promise<boolean> {
  if (!/^rf(q|b|r7|r30|d|a|s|n|c|x|l)$/.test(action)) return false;
  const [rf] = await ctx.sql`
    select rf.id, rf.ref, rf.status, rf.outcome, rf.category, rf.subject_profile_id, rf.reporter_id, rf.feedback_id, rf.announced_at, rf.notice_due_at, rf.reply_text, rf.reply_requested_at, rf.reply_due_at,
           sub.tg_user_id sub_tg, sub.tg_started_bot sub_started, sub.banned_at sub_banned, rep.tg_user_id rep_tg, rep.tg_started_bot rep_started, l.ref l_ref
      from risk_flags rf join profiles sub on sub.id = rf.subject_profile_id join profiles rep on rep.id = rf.reporter_id
      left join listings l on l.id = rf.listing_id where rf.id = ${id}`;
  if (!rf) { await ctx.tg.send(adminId, "This report no longer exists."); return true; }
  const actor = `admin:${adminId}`;
  const open = ["open", "reply_requested"].includes(rf.status);
  const reasonText = CAT_LABEL[rf.category];
  const stale = async () => { await editAdmin(ctx, cq, id, "ℹ️ Already decided."); return true; };
  const tellReporter = (text: string) => DM(ctx, rf.rep_tg, rf.rep_started, text);
  const closeFeedback = () => rf.feedback_id ? ctx.sql`update feedback set status = 'closed' where id = ${rf.feedback_id}` : Promise.resolve();

  if (action === "rfq") {   // due diligence: ask the other person for their side (24 h)
    if (rf.status !== "open") return await stale();
    const sent = await DM(ctx, rf.sub_tg, rf.sub_started, `⚠️ <b>A report was made about job ${esc(String(rf.l_ref ?? ""))}</b> (${rf.ref})\nType: ${reasonText}.\n\nBefore we decide anything, we'd like to hear your side. Please reply within 24 hours.`,
      kb([[{ text: "✍️ Reply now", data: `rp:ans:${id}` }]]));
    await ctx.sql`update risk_flags set status = 'reply_requested', reply_requested_at = now(), reply_due_at = now() + interval '24 hours' where id = ${id}`;
    await audit(ctx, actor, "report_ask_reply", "risk_flag", id);
    await editAdmin(ctx, cq, id, sent ? "💬 Reply requested (24 h)." : "⚠️ Could not DM them (they never started the bot). Decide, or contact them in the group.");
    return true;
  }
  if (action === "rfb" || action === "rfr7" || action === "rfr30") {
    if (!open) return await stale();
    const days = action === "rfr7" ? 7 : action === "rfr30" ? 30 : 0;
    if (!days) {
      await ban(ctx, adminId, Number(rf.sub_tg), `report ${rf.ref}: ${reasonText}`, true);
      await ctx.sql`update risk_flags set status = 'upheld', outcome = 'banned', decided_at = now() where id = ${id}`;
      await DM(ctx, rf.sub_tg, rf.sub_started, `Your access to GP LocumJom was removed after report ${rf.ref} (${reasonText}). If you think this is wrong, send /feedback and quote the reference.`);
    } else {
      await ctx.sql`update profiles set restricted_until = now() + ${days}::int * interval '1 day' where id = ${rf.subject_profile_id}`;
      await mute(ctx, adminId, Number(rf.sub_tg), days * 24);
      await ctx.sql`update risk_flags set status = 'upheld', outcome = 'restricted', decided_at = now() where id = ${id}`;
      await DM(ctx, rf.sub_tg, rf.sub_started, `Your account is restricted for ${days} days after report ${rf.ref} (${reasonText}): you cannot apply for or post jobs, and you are muted in the group. To appeal, send /feedback and quote the reference.`);
    }
    await tellReporter(`🚩 Report ${rf.ref}: we reviewed it and took action. Thank you for helping keep the group safe.`);
    await closeFeedback();
    await audit(ctx, actor, "report_upheld", "risk_flag", id, { outcome: days ? `restricted ${days}d` : "banned" });
    await editAdmin(ctx, cq, id, days ? `🔇 Restricted ${days} days.` : "⛔ Banned, messages removed.");
    return true;
  }
  if (action === "rfd") {
    if (!open) return await stale();
    await ctx.sql`update risk_flags set status = 'dismissed', outcome = 'dismissed', decided_at = now() where id = ${id}`;
    await tellReporter(`🚩 Report ${rf.ref}: we reviewed it and found no grounds for action at this time. If you have more evidence, send /feedback and quote the reference.`);
    if (rf.reply_requested_at) await DM(ctx, rf.sub_tg, rf.sub_started, `Report ${rf.ref} was closed with no action. Thank you for your reply.`);
    await closeFeedback();
    await audit(ctx, actor, "report_dismissed", "risk_flag", id);
    await editAdmin(ctx, cq, id);
    return true;
  }
  if (action === "rfa") {   // announce: preview first
    if (rf.status !== "upheld" || rf.announced_at) return await stale();
    const text = await composeNotice(ctx, id);
    if (!text) return await stale();
    const done = rf.reply_requested_at && (rf.reply_text || (rf.reply_due_at && new Date(rf.reply_due_at) < new Date()));
    await ctx.tg.edit(cq.message.chat.id, cq.message.message_id,
      `📢 <b>Preview: will be posted in 💬 Feedback &amp; Support</b>\n\n${text}\n\n${done ? "✅ Right of reply already given." : "The person is told first and can reply; the notice posts after 24 h."}`,
      { reply_markup: kb([[{ text: "🕒 Post in 24 h", data: `adm:rfs:${id}` }], [{ text: "📣 Post now", data: `adm:rfn:${id}` }], [{ text: "✖ Cancel", data: `adm:rfc:${id}` }]]) });
    return true;
  }
  if (action === "rfs") {   // schedule in 24 h + right of reply
    if (rf.status !== "upheld" || rf.announced_at) return await stale();
    const text = await composeNotice(ctx, id);
    if (!text) return await stale();
    await ctx.sql`update risk_flags set notice_text = ${text}, notice_due_at = now() + interval '24 hours', notice_hold = false where id = ${id}`;
    const canReply = rf.reply_text ? [] : rf.sub_banned ? [] : [[{ text: "✍️ Reply now", data: `rp:ans:${id}` }]];
    await DM(ctx, rf.sub_tg, rf.sub_started, `⚠️ In 24 hours this notice will be posted in the 💬 Feedback & Support topic:\n\n${text}\n\n${rf.sub_banned ? `If it is wrong, send /feedback now and quote ${rf.ref}.` : "If it is wrong, tell us your side now."}`, canReply.length ? kb(canReply) : undefined);
    await audit(ctx, actor, "report_notice_scheduled", "risk_flag", id);
    await editAdmin(ctx, cq, id, "🕒 Notice scheduled in 24 h. They were told and can reply.");
    return true;
  }
  if (action === "rfn") {   // post now (admin's decision)
    if (rf.status !== "upheld" || rf.announced_at) return await stale();
    const ok = await postNotice(ctx, id, actor);
    await editAdmin(ctx, cq, id, ok ? "📣 Notice posted." : "✖ Could not post the notice.");
    return true;
  }
  if (action === "rfc") {   // cancel scheduled notice / close preview
    await ctx.sql`update risk_flags set notice_due_at = null, notice_hold = false, notice_text = null where id = ${id} and announced_at is null`;
    await editAdmin(ctx, cq, id, "✖ Notice cancelled.");
    return true;
  }
  if (action === "rfx") {   // remove a posted notice (appeal succeeded / wrong)
    const [n] = await ctx.sql`update risk_flags set notice_removed_at = now() where id = ${id} and announced_at is not null and notice_removed_at is null returning notice_tg_message_id`;
    if (n?.notice_tg_message_id) await ctx.tg.del(ctx.env.TG_GROUP_ID, Number(n.notice_tg_message_id));
    await audit(ctx, actor, "report_notice_removed", "risk_flag", id);
    await editAdmin(ctx, cq, id, "🗑 Notice removed.");
    return true;
  }
  if (action === "rfl") {   // lift restriction
    await ctx.sql`update profiles set restricted_until = null where id = ${rf.subject_profile_id}`;
    await ctx.tg.call("restrictChatMember", { chat_id: ctx.env.TG_GROUP_ID, user_id: Number(rf.sub_tg), use_independent_chat_permissions: true, permissions: { can_send_messages: true, can_send_photos: true } });
    await audit(ctx, actor, "report_restriction_lifted", "risk_flag", id);
    await editAdmin(ctx, cq, id, "✅ Restriction lifted.");
    return true;
  }
  return false;
}

// ───────── cron (every tick) ─────────
export async function runReportTick(ctx: Ctx) {
  // 1. scheduled notices whose 24 h right of reply is over (not on hold)
  for (const r of await ctx.sql`select id, ref from risk_flags where notice_due_at <= now() and notice_hold = false and announced_at is null and notice_removed_at is null limit 5`) {
    if (await postNotice(ctx, r.id, "system")) {
      const d = await reportDm(ctx, r.id, "📣 Scheduled notice posted.");
      if (d) for (const a of ctx.env.TG_ADMIN_IDS) await ctx.tg.send(a, d.text, d.markup ? { reply_markup: d.markup } : {});
    }
  }
  // 2. 24 h reply window over without a reply → admin decides
  for (const r of await ctx.sql`update risk_flags set reply_nudged_at = now() where status = 'reply_requested' and reply_text is null and reply_due_at <= now() and reply_nudged_at is null returning id`)
    await sendAdminDm(ctx, r.id, "⏰ <b>No reply in 24 h.</b> Decide below.");
  // 3. notices expire after 12 months
  for (const r of await ctx.sql`update risk_flags set notice_removed_at = now() where announced_at < now() - interval '12 months' and notice_removed_at is null and notice_tg_message_id is not null returning notice_tg_message_id`)
    await ctx.tg.del(ctx.env.TG_GROUP_ID, Number(r.notice_tg_message_id));
}

/** Ops path (cron job `rfdecide`): the owner's decision on a report without tapping the DM buttons. Same effects as adm:rfr7/rfr30 + adm:rfn. */
export async function opsDecide(ctx: Ctx, ref: string, o: { days: 7 | 30; category?: string; announce?: "feedback" | "general" }) {
  const [rf] = await ctx.sql`
    select rf.id, rf.status, rf.category, rf.subject_profile_id, rf.reporter_id, rf.feedback_id, sub.tg_user_id sub_tg, sub.tg_started_bot sub_started,
           rep.tg_user_id rep_tg, rep.tg_started_bot rep_started
      from risk_flags rf join profiles sub on sub.id = rf.subject_profile_id join profiles rep on rep.id = rf.reporter_id where rf.ref = ${ref}`;
  if (!rf || !["open", "reply_requested"].includes(rf.status)) return { ok: false, error: "unknown or already decided" };
  if (o.category && Object.values(CODE_CAT).includes(o.category)) await ctx.sql`update risk_flags set category = ${o.category} where id = ${rf.id}`;
  const [{ cat }] = await ctx.sql`select category cat from risk_flags where id = ${rf.id}`;
  const reasonText = CAT_LABEL[cat];
  await ctx.sql`update profiles set restricted_until = now() + ${o.days}::int * interval '1 day' where id = ${rf.subject_profile_id}`;
  await mute(ctx, 0, Number(rf.sub_tg), o.days * 24);
  await ctx.sql`update risk_flags set status = 'upheld', outcome = 'restricted', decided_at = now() where id = ${rf.id}`;
  await DM(ctx, rf.sub_tg, rf.sub_started, `Your account is restricted for ${o.days} days after report ${ref} (${reasonText}): you cannot apply for or post jobs, and you are muted in the group. To appeal, send /feedback and quote the reference.`);
  await audit(ctx, "ops", "report_upheld", "risk_flag", rf.id, { outcome: `restricted ${o.days}d`, via: "ops" });
  let posted = false;
  if (o.announce) posted = await postNotice(ctx, rf.id, "ops", o.announce);
  await ctx.sql`update feedback set status = 'closed' where id = ${rf.feedback_id}`;
  await DM(ctx, rf.rep_tg, rf.rep_started, `🚩 Report <b>${ref}</b>: we reviewed it and the admins took action: the member is restricted for ${o.days} days${posted ? " and a community notice was posted in the group" : ""}. Thank you for helping keep the group safe.`);
  return { ok: true, posted };
}
