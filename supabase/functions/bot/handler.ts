// Telegram update router. Stateless: per-user step in bot_state. Every DM screen = buttons first (non-tech users).
import { memberCallback, memberCommand } from "./members.ts";
import { kb } from "../_shared/tg.ts";
import { esc, renderCard, cardKeyboard } from "../_shared/card.ts";
import { CONSENT_Q, NOTICE_VERSION, PRIVACY_SHORT, SEGMENTS, WELCOME, R_REPLY, CV_PROMPT, CV_SAVED, CV_BAD, CV_PHOTO } from "../_shared/copy.ts";
import { friendly } from "../_shared/db.ts";
import {
  type Ctx, type Profile, upsertTgProfile, profileByTg, recordConsent, hasConsent, applyToListing, decideApplication, markOutcome,
  setListingStatus, cardRow, listingLine, publishListing, syncCard, syncEvent, refreshCalendar, audit, applicantSummary,
  sendCv, CV_MIME, CV_MAX_BYTES, postBlock, addPostRole, normPhone,
} from "../_shared/service.ts";
import { onFillAnswer, saveFillNote } from "../_shared/fill.ts";
import { handleIntake, askNextField, applyFix, guardGroupMessage, POST_ROLE_Q, POST_ROLE_KB } from "./intake.ts";
import { onJoinRequest, onJoinCallback } from "./join.ts";
import { onPromoMessage, decidePromo } from "./promo.ts";
import { startClinic, onClinicText, type ClinicStep } from "./clinic.ts";
import { startFeedback, onFeedbackMessage, onFeedbackAdmin, onAdminReply } from "./feedback.ts";
import { reportStart, onReportCallback, onReportStep, onReportAdmin } from "./reports.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

const MENU = (env: Ctx["env"]) => ({
  keyboard: [
    [{ text: "🔎 Find Jobs" }, { text: "🔔 Job Alerts" }],
    [{ text: "✍️ Post a Job" }, { text: "📋 My Listings" }],
    [{ text: "👤 Profile" }, { text: "📱 Open GP LocumJom", web_app: { url: env.WEB_URL } }],
  ],
  resize_keyboard: true, is_persistent: true,
});

export async function handleUpdate(ctx: Ctx, u: Any): Promise<void> {
  try {
    if (u.chat_join_request) return await onJoinRequest(ctx, u.chat_join_request);
    if (u.callback_query) return await onCallback(ctx, u.callback_query);
    const msg = u.message ?? u.edited_message;
    if (!msg?.from) return;
    if (msg.chat.id === ctx.env.TG_GROUP_ID) return await onGroupMessage(ctx, msg, !!u.edited_message);
    if (msg.chat.type === "private") return await onPrivate(ctx, msg);
  } catch (e) {
    console.error("update failed", e);
    const chat = u.callback_query?.from?.id ?? (u.message?.chat?.type === "private" ? u.message.chat.id : null);
    if (chat) await ctx.tg.send(chat, esc(friendly(e)));
  }
}

// ───────── group ─────────
async function onGroupMessage(ctx: Ctx, msg: Any, edited: boolean) {
  // learn topic names (Bot API cannot list topics) → setup adopts / closes legacy topics
  const tc = msg.forum_topic_created ?? msg.reply_to_message?.forum_topic_created ?? msg.forum_topic_edited;
  const tid = msg.forum_topic_created ? msg.message_thread_id : msg.message_thread_id;
  if (tc?.name && tid) await ctx.sql`insert into tg_topic_seen (thread_id, name) values (${tid}, ${tc.name})
      on conflict (thread_id) do update set name = excluded.name, seen_at = now()`;
  const isService = msg.new_chat_members || msg.left_chat_member || msg.new_chat_title || msg.pinned_message || msg.forum_topic_created;
  if (isService) {
    if (!ctx.env.INTAKE_DRY_RUN && !msg.pinned_message) await ctx.tg.del(ctx.env.TG_GROUP_ID, msg.message_id);
    return;
  }
  if (msg.sender_chat?.id === ctx.env.TG_GROUP_ID || ctx.env.TG_ADMIN_IDS.includes(msg.from.id)) return; // admins
  if (msg.from.is_bot) return;
  if (edited) return;
  // D-29/D-32 member-open topics: intake + doctor + ca (locum) · hiring_post + hiring (permanent) · locums (Available to Work) · promos (admin approval)
  // a post in the wrong topic is still carded into the right one (card.ts topicKey), the raw post is deleted
  const open = await ctx.sql`select key, thread_id from tg_topics where key in ('intake', 'doctor', 'ca', 'hiring_post', 'hiring', 'locums', 'promos', 'events')`;
  const hit = open.find((t) => Number(t.thread_id) === Number(msg.message_thread_id));
  if (hit?.key === "promos" || hit?.key === "events") return await onPromoMessage(ctx, msg, hit.key);
  const HINT: Record<string, Parameters<typeof handleIntake>[2]> = {
    hiring_post: { kindHint: "permanent" }, hiring: { kindHint: "permanent" }, locums: { kindHint: "available" },
    doctor: { kindHint: "locum_vacancy", roleHint: "doctor" }, ca: { kindHint: "locum_vacancy" },
  };
  if (hit) return await handleIntake(ctx, msg, HINT[hit.key] ?? {});
  return await guardGroupMessage(ctx, msg);
}

// ───────── private chat ─────────
async function setStep(ctx: Ctx, tgId: number, step: string, data: unknown = {}) {
  await ctx.sql`insert into bot_state (tg_user_id, step, data) values (${tgId}, ${step}, ${ctx.sql.json(data as never)})
                on conflict (tg_user_id) do update set step = excluded.step, data = excluded.data, updated_at = now()`;
}
async function getStep(ctx: Ctx, tgId: number): Promise<{ step: string; data: Any } | undefined> {
  const [s] = await ctx.sql`select step, data from bot_state where tg_user_id = ${tgId}`;
  return s as never;
}
async function clearStep(ctx: Ctx, tgId: number) { await ctx.sql`delete from bot_state where tg_user_id = ${tgId}`; }

async function onPrivate(ctx: Ctx, msg: Any) {
  const tgId = msg.from.id;
  const text: string = msg.text ?? "";
  const p = await upsertTgProfile(ctx, msg.from, true);
  if (p.banned_at && text !== "/feedback" && (await getStep(ctx, tgId))?.step !== "feedback")   // restricted members can still appeal privately
    return void await ctx.tg.send(tgId, "Your account is restricted. If you think this is a mistake, send /feedback.");

  if (msg.contact) {
    if (msg.contact.user_id !== tgId) return void await ctx.tg.send(tgId, "Please share your own number using the button.");
    await ctx.sql`update profiles set phone = ${msg.contact.phone_number} where id = ${p.id}`;
    await ctx.tg.send(tgId, "📞 Saved. Your number is only shared when you accept or are accepted.", { reply_markup: MENU(ctx.env) });
    const st = await getStep(ctx, tgId);
    if (st?.step === "need_phone" && st.data.ref) { await clearStep(ctx, tgId); return await startApply(ctx, { ...p, phone: msg.contact.phone_number }, st.data.ref); }
    if (["doctor", "ca", "ma"].includes(p.role ?? "") && !p.cv_file_id && !st) {
      await setStep(ctx, tgId, "cv", {});
      await ctx.tg.send(tgId, CV_PROMPT, { reply_markup: kb([[{ text: "⏭ Skip for now", data: "cv:skip" }]]) });
    }
    return;
  }

  {
    const st0 = await getStep(ctx, tgId);
    if (st0?.step === "feedback" && !(text.startsWith("/") && text !== "/feedback")) return await onFeedbackMessage(ctx, p, msg);
    if ((st0?.step === "report" || st0?.step === "rf_reply") && !text.startsWith("/")) { await onReportStep(ctx, p, msg, st0); return; }   // D-58
    if (st0?.step === "fb_reply" && text && !text.startsWith("/") && ctx.env.TG_ADMIN_IDS.includes(tgId)) return await onAdminReply(ctx, tgId, st0.data.id, text);
    if (st0?.step === "fill_why" && text && !text.startsWith("/")) {   // D-52 optional "what would have helped?" (valid 24 h)
      const [fresh] = await ctx.sql`delete from bot_state where tg_user_id = ${tgId} and updated_at > now() - interval '24 hours' returning 1`;
      if (fresh) {
        await saveFillNote(ctx, p.id, st0.data.ref, text);
        return void await ctx.tg.send(tgId, "🙏 Noted, thank you. Our team reads every answer.", { reply_markup: MENU(ctx.env) });
      }
      await clearStep(ctx, tgId);
    }
  }
  if (msg.document) return await onCvUpload(ctx, p, msg.document);
  if (msg.photo && !text) return void await ctx.tg.send(tgId, CV_PHOTO);

  if (text.startsWith("/")) {
    const [cmd, ...rest] = text.split(/\s+/);
    const arg = rest.join(" ");
    switch (cmd.replace(/@\w+$/, "")) {
      case "/start": return await onStart(ctx, p, arg);
      case "/menu": case "/help": return await showMenu(ctx, p);
      case "/jobs": return await findJobsStart(ctx, p);
      case "/alerts": return await alertsList(ctx, p);
      case "/post": return await postStart(ctx, p);
      case "/my": return await myListings(ctx, p);
      case "/profile": return await profileView(ctx, p);
      case "/privacy": return await privacyView(ctx, p);
      case "/cv": return await cvView(ctx, p);
      case "/feedback": case "/support": return await startFeedback(ctx, p);
      case "/report": await reportStart(ctx, p); return;   // D-58
      case "/event": return void await ctx.tg.send(tgId, "Submit a medical event (CPD, course, talk, exhibition). Our admin approves it before it appears in 📅 Medical Events.",
        { reply_markup: kb([[{ text: "📅 Submit an event", web_app: `${ctx.env.WEB_URL}/#/events/new` }]]) });
      case "/cancel": await clearStep(ctx, tgId); return void await ctx.tg.send(tgId, "Cancelled.", { reply_markup: MENU(ctx.env) });
      case "/queue": case "/stats": case "/verify":
        if (!ctx.env.TG_ADMIN_IDS.includes(tgId)) return;
        return await adminCommand(ctx, tgId, cmd, arg);
      case "/member": case "/ban": case "/unban": case "/mute": case "/unmute": case "/joins":
        if (!ctx.env.TG_ADMIN_IDS.includes(tgId)) return;
        return await memberCommand(ctx, tgId, cmd, arg);
      default: return await showMenu(ctx, p);
    }
  }

  switch (text) {
    case "🔎 Find Jobs": return await findJobsStart(ctx, p);
    case "⏭ Later": return void await ctx.tg.send(tgId, "OK. You can share it any time; it is needed when you apply.", { reply_markup: MENU(ctx.env) });
    case "🔔 Job Alerts": return await alertsList(ctx, p);
    case "✍️ Post a Job": return await postStart(ctx, p);
    case "📋 My Listings": return await myListings(ctx, p);
    case "👤 Profile": return await profileView(ctx, p);
  }

  const st = await getStep(ctx, tgId);
  if (st?.step === "fix") {
    const err = await applyFix(ctx, p, st.data.ref, st.data.field, text);
    if (err) return void await ctx.tg.send(tgId, esc(err));
    await clearStep(ctx, tgId);
    return await askNextField(ctx, p, st.data.ref);
  }
  if (st?.step === "clinic" && text && !text.startsWith("/")) {   // D-46 clinic details
    const done = await onClinicText(ctx, p, st.data as ClinicStep, text);
    if (!done) return;
    if (done.then === "state") return await statePicker(ctx, tgId, "Which state is the clinic in?", (id) => `hs:${id}`);
    if ((done.held as Any)?.text) return await postHeld(ctx, p, done.held as Any);
    return await postStart(ctx, p);
  }
  if (st?.step === "need_phone" && text && !text.startsWith("/")) {
    const ph = normPhone(text);
    if (!ph) return void await ctx.tg.send(tgId, "Please tap 📞 Share my number, or type a Malaysian number like 012-345 6789.");
    await ctx.sql`update profiles set phone = ${ph} where id = ${p.id}`;
    await clearStep(ctx, tgId);
    await ctx.tg.send(tgId, "📞 Saved. Your number is only shared when you accept or are accepted.", { reply_markup: MENU(ctx.env) });
    if (st.data.ref) return await startApply(ctx, { ...p, phone: ph }, st.data.ref);
    return;
  }
  if (st?.step === "apc") {   // D-48: "APC still active this year? (Yes/No)" — typed answer also accepted
    const yes = /^(y|ya|yes|yup|ok|active|aktif)\b/i.test(text.trim()), no = /^(n|no|tidak|tak|not)\b/i.test(text.trim());
    if (!yes && !no) return void await ctx.tg.send(tgId, "Please tap ✅ Yes or ❌ No above.");
    return await onApcAnswer(ctx, p, yes, Number(st.data.y) || myYear(), st.data.ref);
  }
  if (st?.step === "ca_exp") {   // D-48: Clinic Assistant experience — any number of years, or "no"
    const n = /^(n|no|tidak|tak|none|new|baru)\b/i.test(text.trim()) ? 0 : Number((/\d{1,2}/.exec(text) ?? [])[0]);
    if (!Number.isFinite(n) || n > 60) return void await ctx.tg.send(tgId, "Tap a button above, or type the number of years (e.g. 3).");
    return await onDsaExp(ctx, p, n, st.data.ref);
  }
  if (st?.step === "post" || (text.length > 40 && /locum|ca|doctor|hiring|klinik|clinic/i.test(text))) {
    await clearStep(ctx, tgId);
    if (!(await requireOnboarded(ctx, p))) return;
    return await handleIntake(ctx, msg, { viaDm: true });
  }
  return await showMenu(ctx, p);
}

// ───────── CV (D-36) ─────────
async function cvView(ctx: Ctx, p: Profile) {
  if (!(await requireOnboarded(ctx, p))) return;
  const tgId = Number(p.tg_user_id);
  if (p.cv_file_id) return void await ctx.tg.send(tgId, `📄 Saved CV: <b>${esc(p.cv_file_name ?? "file")}</b>\nShared only with posters you apply to. Send a new file to replace it.`,
    { reply_markup: kb([[{ text: "🗑 Remove my CV", data: "cv:del" }]]) });
  await setStep(ctx, tgId, "cv", {});
  await ctx.tg.send(tgId, CV_PROMPT, { reply_markup: kb([[{ text: "⏭ Skip for now", data: "cv:skip" }]]) });
}

async function onCvUpload(ctx: Ctx, p: Profile, d: Any) {
  if (!(await requireOnboarded(ctx, p))) return;
  const tgId = Number(p.tg_user_id);
  if (!CV_MIME.includes(d.mime_type) || (d.file_size ?? 0) > CV_MAX_BYTES) return void await ctx.tg.send(tgId, CV_BAD);
  const name = String(d.file_name ?? "CV").slice(0, 120);
  await ctx.sql`update profiles set cv_file_id = ${d.file_id}, cv_file_name = ${name}, cv_mime = ${d.mime_type}, cv_uploaded_at = now() where id = ${p.id}`;
  await ctx.tg.send(tgId, CV_SAVED, { reply_markup: MENU(ctx.env) });
  await askOptIns(ctx, p);
  const st = await getStep(ctx, tgId);
  if (st?.step !== "cv") return;
  await clearStep(ctx, tgId);
  if (!st.data.app_id) return;
  // CV added right after applying → send it to that poster now (if reachable), with the decision buttons.
  const [a] = await ctx.sql`select a.id, a.status, l.ref, po.tg_user_id po_tg, po.tg_started_bot po_ok from applications a
      join listings l on l.id = a.listing_id join profiles po on po.id = l.poster_id where a.id = ${st.data.app_id}`;
  if (!a?.po_ok || !["applied", "shortlisted"].includes(a.status)) return;
  await ctx.tg.doc(Number(a.po_tg), d.file_id, `📄 CV added by ${esc(p.display_name ?? "the applicant")} for <b>${a.ref}</b>\nConfidential: use only to assess this application.`,
    { reply_markup: kb([[{ text: "✅ Accept", data: `acc:${a.id}` }, { text: "❌ Decline", data: `dec:${a.id}` }]]) });
}

/** APC expiry from free text: 31/12/2026 · 31-12-26 · 12/2026 · Dec 2026 → ISO date (month-only = last day of month). */
export function parseApc(t: string): string | null {
  const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const yr = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));
  const end = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  let m = /(\d{1,2})[\/.\- ](\d{1,2})[\/.\- ](\d{4}|\d{2})\b/.exec(t);
  if (m && +m[2] >= 1 && +m[2] <= 12 && +m[1] >= 1 && +m[1] <= 31) return `${yr(m[3])}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = /\b(\d{1,2})[\/.\-](\d{4})\b/.exec(t);
  if (m && +m[1] >= 1 && +m[1] <= 12) return end(+m[2], +m[1]);
  m = /\b(\d{1,2}\s+)?([a-z]{3})[a-z]*\.?\s+(\d{4})\b/i.exec(t);
  if (m && MON.includes(m[2].toLowerCase())) {
    const mo = MON.indexOf(m[2].toLowerCase()) + 1;
    return m[1] ? `${m[3]}-${String(mo).padStart(2, "0")}-${m[1].trim().padStart(2, "0")}` : end(+m[3], mo);
  }
  return null;
}

async function requireOnboarded(ctx: Ctx, p: Profile): Promise<boolean> {
  if (p.onboarded_at && (await hasConsent(ctx, p.id))) return true;
  await onStart(ctx, p, "");
  return false;
}

async function onStart(ctx: Ctx, p: Profile, payload: string) {
  const tgId = Number(p.tg_user_id);
  if (payload === "fb") return await startFeedback(ctx, p);   // feedback never waits for sign-up (stuck people must be able to report it)
  if (payload === "rep") return await reportStart(ctx, p);   // D-58: from the Feedback & Support pin
  if (payload === "pr") {   // D-45/46: job post held in the group → confirm role / add clinic details, then it goes live
    const st = await getStep(ctx, tgId);
    const held = st?.step === "post_role" ? st.data : undefined;
    const block = await postBlock(ctx, p.id);
    if (block === "clinic") return await startClinic(ctx, p, "post", held);
    if (!block && held?.text) { await clearStep(ctx, tgId); return await postHeld(ctx, p, held); }
    return void await ctx.tg.send(tgId, POST_ROLE_Q, { reply_markup: POST_ROLE_KB });
  }
  if (payload) await setStep(ctx, tgId, "pending", { payload });
  if (payload.startsWith("ob_")) await audit(ctx, String(tgId), "onboard_link", "profile", p.id, { src: payload.slice(3, 30), returning: !!p.onboarded_at });
  // posters finishing / managing their own post only need consent (given by posting), not the full member setup
  if ((payload.startsWith("fin_") || payload.startsWith("mg_")) && (await hasConsent(ctx, p.id))) return await runPayload(ctx, p, payload);
  if (!(p.onboarded_at && (await hasConsent(ctx, p.id)))) {
    // one message: welcome + privacy notice + the single required consent (optional consents come at the end, never block)
    return void await ctx.tg.send(tgId, `${WELCOME}\n\n${PRIVACY_SHORT.replace("{privacy_url}", ctx.env.PRIVACY_URL)}\n\n${CONSENT_Q.platform_use}`,
      { reply_markup: kb([[{ text: "✅ Agree & continue", data: "c:platform_use:y" }], [{ text: "Not now", data: "c:platform_use:n" }]]) });
  }
  if (payload) return await runPayload(ctx, p, payload);
  return await showMenu(ctx, p);
}

async function runPayload(ctx: Ctx, p: Profile, payload: string) {
  await clearStep(ctx, Number(p.tg_user_id));
  if (payload.startsWith("apply_")) return await startApply(ctx, p, payload.slice(6));
  if (payload.startsWith("fin_")) return await askNextField(ctx, p, payload.slice(4));
  if (payload.startsWith("mg_")) return await manageListing(ctx, p, payload.slice(3));
  if (payload === "cv") return await cvView(ctx, p);
  if (payload.startsWith("ob_")) return await showMenu(ctx, p);
  return await showMenu(ctx, p);
}

async function showMenu(ctx: Ctx, p: Profile) {
  await ctx.tg.send(Number(p.tg_user_id), "What would you like to do?\n\n🔎 Find Jobs – browse by role and state\n🔔 Job Alerts – get matching jobs by DM\n✍️ Post a Job – send your job in any format\n📋 My Listings – applicants and status\n💬 /feedback – errors, ideas, questions (private to admins)",
    { reply_markup: MENU(ctx.env) });
}

// ───────── onboarding ─────────
async function onConsent(ctx: Ctx, p: Profile, cq: Any, purpose: string, yes: boolean) {
  const tgId = Number(p.tg_user_id);
  await recordConsent(ctx, p.id, purpose, yes, "telegram", NOTICE_VERSION);
  await ctx.tg.edit(tgId, cq.message.message_id, `${CONSENT_Q[purpose]}\n→ ${yes ? "Yes" : "No"}`);
  if (purpose !== "platform_use") return;   // optional opt-ins: recorded, nothing else to do (asked once after setup, or in /privacy)
  if (!yes) return void await ctx.tg.send(tgId, `No problem. You can still browse jobs in the group and at ${ctx.env.WEB_URL}. Tap /start any time to join.`);
  if (p.onboarded_at) {
    const st = await getStep(ctx, tgId);
    if (st?.step === "pending" && st.data.payload) return await runPayload(ctx, p, st.data.payload);
    return await showMenu(ctx, p);
  }
  const admin = ctx.env.TG_ADMIN_IDS.includes(tgId);
  await ctx.tg.send(tgId, admin ? "Who are you?\n<i>Admin: a role is only needed if you also want to post or apply (e.g. for testing). Review alerts work without one.</i>" : "Who are you?",
    { reply_markup: kb([...SEGMENTS.map((s) => [{ text: s.label, data: `seg:${s.key}` }]), ...(admin ? [[{ text: "🛡 Skip — admin only", data: "seg:admin" }]] : [])]) });
}

async function onSegment(ctx: Ctx, p: Profile, cq: Any, seg: string) {
  if (seg === "admin" && ctx.env.TG_ADMIN_IDS.includes(Number(p.tg_user_id))) {
    return void await ctx.tg.edit(Number(p.tg_user_id), cq.message.message_id,
      "🛡 <b>Admin account ready.</b>\nReview alerts arrive here automatically (anything waiting over 15 min).\n\n/queue · posts, promos, events\n/joins · held join requests\n/stats · funnel\n\nTap /start any time to set up a member role.");
  }
  const s = SEGMENTS.find((x) => x.key === seg);
  if (!s) return;
  await ctx.sql`update profiles set role = ${s.role}::user_role, segment = ${s.key}::segment where id = ${p.id}`;
  await ctx.tg.edit(Number(p.tg_user_id), cq.message.message_id, `Who are you?\n→ ${s.label}`);
  if (s.role === "clinic") {   // D-46: clinic name, phone, email before anything else
    const [r] = await ctx.sql`select fn_clinic_ready(${p.id}) ok`;
    if (!r.ok) return await startClinic(ctx, p, "state");
  }
  await statePicker(ctx, Number(p.tg_user_id), "Which state are you based in?", (id) => `hs:${id}`);
}

async function statePicker(ctx: Ctx, chat: number, text: string, data: (id: number) => string, extra?: { text: string; data: string }) {
  const st = await ctx.sql`select id, name from regions where level = 1 and country_code = 'MY' order by name`;
  const rows: { text: string; data: string }[][] = [];
  for (let i = 0; i < st.length; i += 3) rows.push(st.slice(i, i + 3).map((s) => ({ text: s.name, data: data(s.id) })));
  if (extra) rows.push([extra]);
  await ctx.tg.send(chat, text, { reply_markup: kb(rows) });
}

/** Optional opt-ins, asked once (skipped while someone is mid-task; asked after their CV step instead). */
async function askOptIns(ctx: Ctx, p: Profile) {
  const [had] = await ctx.sql`select 1 from consent_log where profile_id = ${p.id} and purpose <> 'platform_use' limit 1`;
  const [asked] = await ctx.sql`select 1 from audit_log where actor = ${"tg:" + p.tg_user_id} and action = 'optins_asked' limit 1`;
  if (had || asked) return;
  await ctx.sql`insert into audit_log (actor, action, entity, entity_id) values (${"tg:" + p.tg_user_id}, 'optins_asked', 'profile', ${p.id})`;
  await ctx.tg.send(Number(p.tg_user_id), "Optional (change any time in /privacy). Default is off:", { reply_markup: kb([
    [{ text: "📣 Send me medical event & offer news", data: "c:marketing:y" }],
    [{ text: "🤝 Share my name, role & area with medical suppliers", data: "c:third_party_sharing:y" }]]) });
}

async function onHomeState(ctx: Ctx, p: Profile, cq: Any, stateId: number) {
  const tgId = Number(p.tg_user_id);
  const [p2] = await ctx.sql<Profile[]>`update profiles set home_region_id = ${stateId}, onboarded_at = coalesce(onboarded_at, now()) where id = ${p.id} returning *`;
  const [r] = await ctx.sql`select name from regions where id = ${stateId}`;
  await ctx.tg.edit(tgId, cq.message.message_id, `Based in → ${r.name}`);
  if (["doctor", "ca", "ma"].includes(p2.role ?? "")) {
    const role = p2.role as "doctor" | "ca" | "ma";
    await ctx.sql`insert into saved_searches (profile_id, role_needed, state_ids) select ${p.id}, ${role}::role_needed, ${[stateId]}
                  where not exists (select 1 from saved_searches where profile_id = ${p.id})`;
  }
  // Came here to do something (apply / finish a post / see applicants)? Do it now — no detours (phone is asked after applying).
  const st = await getStep(ctx, tgId);
  const busy = st?.step === "pending" && st.data.payload;
  if (["doctor", "ca", "ma"].includes(p2.role ?? "")) {
    const role = p2.role as "doctor" | "ca" | "ma";
    await ctx.tg.send(tgId, `✅ You're set up.\n🔔 Job alerts are ON for ${ROLE_NAME[role]} jobs in ${r.name}. Change them in 🔔 Job Alerts.`, { reply_markup: MENU(ctx.env) });
  } else {
    await ctx.tg.send(tgId, "✅ You're set up. Post a job any time by sending it to me, or in ✍️ Post Locum Job Listings in the group.", { reply_markup: MENU(ctx.env) });
  }
  if (!busy && !p2.phone) await ctx.tg.send(tgId, "📞 Recommended: share your phone number now. It's needed to apply for jobs, and is shared only after an application is accepted (never public).",
    { reply_markup: { keyboard: [[{ text: "📞 Share my number", request_contact: true }], [{ text: "⏭ Later" }]], resize_keyboard: true, one_time_keyboard: true } });
  if (busy) return void await runPayload(ctx, p2, st.data.payload);
  await askOptIns(ctx, p2);
}

// ───────── find jobs ─────────
/** Phone is required to apply (D-45). Ask once a week, only when a doctor / MA / clinic assistant without a number is browsing jobs (no bulk DMs).
 *  Medical students / housemen are skipped: they can't be offered as locum doctors. */
export async function phoneNudge(ctx: Ctx, p: Profile) {
  if (!["doctor", "ma", "ca"].includes(p.role ?? "") || p.phone || ["medical_student", "houseman"].includes(p.segment ?? "")) return;
  const [hit] = await ctx.sql`update profiles set phone_nudge_at = now() where id = ${p.id} and phone is null
      and (phone_nudge_at is null or phone_nudge_at < now() - interval '7 days') returning 1`;
  if (!hit) return;
  await ctx.tg.send(Number(p.tg_user_id), "📞 Tip: add your phone number now so applying is one tap. Clinics see it only after they accept you, never in the group.",
    { reply_markup: { keyboard: [[{ text: "📞 Share my number", request_contact: true }], [{ text: "⏭ Later" }]], resize_keyboard: true, one_time_keyboard: true } });
}

async function findJobsStart(ctx: Ctx, p: Profile) {
  await phoneNudge(ctx, p);
  const role = ["doctor", "ca", "ma"].includes(p.role ?? "") ? p.role as "doctor" | "ca" | "ma" : null;
  if (!role) {
    return void await ctx.tg.send(Number(p.tg_user_id), "Which jobs?", { reply_markup: kb([[{ text: ROLE_BTN.doctor, data: "fj:r:doctor" }], [{ text: ROLE_BTN.ma, data: "fj:r:ma" }], [{ text: ROLE_BTN.ca, data: "fj:r:ca" }]]) });
  }
  await statePicker(ctx, Number(p.tg_user_id), `${ROLE_BTN[role]} jobs · choose a state`, (id) => `fj:s:${role}:${id}:0`,
    { text: "🇲🇾 Anywhere", data: `fj:s:${role}:0:0` });
}

async function findJobsList(ctx: Ctx, chat: number, role: string, stateId: number, offset: number) {
  const rows = await ctx.sql`select s.ref from search_listings(p_role => ${role}::role_needed,
      p_state_ids => ${stateId ? [stateId] : null}::int[], p_sort => 'date', p_limit => 6, p_offset => ${offset}) s`;
  if (!rows.length) {
    return void await ctx.tg.send(chat, offset ? "No more jobs." : "No open jobs here right now. Turn on 🔔 Job Alerts and we'll DM you when one is posted.",
      { reply_markup: kb([[{ text: "🔔 Alert me", data: `al:s:${role}:${stateId}` }]]) });
  }
  const shown = rows.slice(0, 5);
  const lines: string[] = [];
  for (const r of shown) {
    const l = await cardRow(ctx, r.ref);
    if (l) lines.push(listingLine(l, ctx.env));
  }
  const buttons = shown.map((r) => ({ text: `✋ ${r.ref}`, data: `ap:${r.ref}` }));
  const nav = [{ text: "🔔 Alert me", data: `al:s:${role}:${stateId}` }];
  if (rows.length > 5) nav.unshift({ text: "More ▶", data: `fj:s:${role}:${stateId}:${offset + 5}` });
  await ctx.tg.send(chat, lines.join("\n\n"), { reply_markup: kb([buttons.slice(0, 3), buttons.slice(3), nav].filter((r) => r.length)) });
}

// ───────── apply ─────────
async function startApply(ctx: Ctx, p: Profile, ref: string) {
  const tgId = Number(p.tg_user_id);
  if (!(await requireOnboarded(ctx, p))) { await setStep(ctx, tgId, "pending", { payload: `apply_${ref}` }); return; }
  const l = await cardRow(ctx, ref);
  if (!l || l.status !== "open") return void await ctx.tg.send(tgId, "This listing is no longer open. 🔎 Find Jobs shows what's open now.");
  // D-48: doctors answer one Yes/No: APC active for the year of the job (Malaysian APCs run per calendar year → 31 Dec)
  if (l.role_needed === "doctor" && p.role === "doctor" && l.kind !== "available") {
    const need = l.slots.map((x) => x.date).sort().pop() ?? new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
    const have = p.apc_expiry ? new Date(p.apc_expiry as unknown as string).toISOString().slice(0, 10) : "";
    if (have < need) {
      const y = Number(need.slice(0, 4));
      await setStep(ctx, tgId, "apc", { ref, y });
      return void await ctx.tg.send(tgId, `🪪 <b>APC still active ${y === myYear() ? `this year (${y})` : `for ${y}`}?</b>`,
        { reply_markup: kb([[{ text: "✅ Yes", data: `apc:y:${y}:${ref}` }, { text: "❌ No", data: `apc:n:${y}:${ref}` }]]) });
    }
  }
  // D-48: Clinic Assistant — no checks, just experience (asked once)
  if ((l.role_needed === "ca" || l.role_needed === "ma") && l.kind !== "available" && p.years_experience == null) {
    await setStep(ctx, tgId, "ca_exp", { ref });
    return void await ctx.tg.send(tgId, `${ROLE_BTN[l.role_needed as "ca" | "ma"].split(" ")[0]} <b>Do you have experience as a ${ROLE_NAME[l.role_needed as "ca" | "ma"]} before?</b>`,
      { reply_markup: kb([[{ text: "❌ No, new", data: `dx:0:${ref}` }, { text: "1 yr", data: `dx:1:${ref}` }, { text: "2 yrs", data: `dx:2:${ref}` }],
        [{ text: "3–5 yrs", data: `dx:3:${ref}` }, { text: "6–10 yrs", data: `dx:6:${ref}` }, { text: "10+ yrs", data: `dx:10:${ref}` }]]) });
  }
  if (!p.phone) {   // D-45: phone is required to apply
    await setStep(ctx, tgId, "need_phone", { ref });
    return void await ctx.tg.send(tgId, "📞 To apply, share your phone number. The clinic sees it only after accepting you. Tap the button, or type it (e.g. 012-345 6789).",
      { reply_markup: { keyboard: [[{ text: "📞 Share my number", request_contact: true }]], resize_keyboard: true, one_time_keyboard: true } });
  }
  try {
    const { id: appId, delivered } = await applyToListing(ctx, ref, p);
    await ctx.tg.send(tgId, delivered
      ? `✅ Sent to the poster of <b>${ref}</b>.\nIf they accept, you'll get their contact here.`
      : `✅ Applied to <b>${ref}</b>.\nThe poster hasn't connected to this bot yet, so we've notified them in the group. If they accept, you'll get their contact here.`,
      { reply_markup: MENU(ctx.env) });
    if (p.cv_file_id) await ctx.tg.send(tgId, `📄 Your saved CV (${esc(p.cv_file_name ?? "file")}) is attached to this application.`);
    else {
      await setStep(ctx, tgId, "cv", { ref, app_id: appId });
      await ctx.tg.send(tgId, CV_PROMPT, { reply_markup: kb([[{ text: "⏭ Skip for now", data: "cv:skip" }]]) });
    }
  } catch (e) {
    await ctx.tg.send(tgId, esc(friendly(e)));
  }
}

const ROLE_NAME = { doctor: "Doctor", ca: "Clinic Assistant", ma: "Medical Assistant" } as const;
const ROLE_BTN = { doctor: "🩺 Doctor", ca: "🧑‍⚕️ Clinic Assistant", ma: "💉 Medical Assistant (PPP)" } as const;
const myYear = () => new Date(Date.now() + 8 * 3600_000).getUTCFullYear();   // MYT

async function onApcAnswer(ctx: Ctx, p: Profile, yes: boolean, year: number, ref?: string) {
  const tgId = Number(p.tg_user_id);
  await clearStep(ctx, tgId);
  if (!yes) return void await ctx.tg.send(tgId, "Doctor locums need an active APC (Medical Act 1971). Once it's renewed, tap Apply again. Meanwhile you can still browse jobs and keep 🔔 Job Alerts on.", { reply_markup: MENU(ctx.env) });
  const iso = `${year}-12-31`;   // self-declared, per calendar year
  await ctx.sql`update profiles set apc_expiry = ${iso} where id = ${p.id}`;
  await audit(ctx, String(tgId), "apc_yes", "profile", p.id, { year });
  if (ref) return await startApply(ctx, { ...p, apc_expiry: new Date(iso) }, ref);
}

async function onDsaExp(ctx: Ctx, p: Profile, years: number, ref?: string) {
  const tgId = Number(p.tg_user_id);
  await clearStep(ctx, tgId);
  await ctx.sql`update profiles set years_experience = ${years} where id = ${p.id}`;
  await ctx.sql`update profile_roles set years_experience = ${years} where profile_id = ${p.id} and role in ('ca', 'ma')`;
  if (ref) return await startApply(ctx, { ...p, years_experience: years }, ref);
}

// ───────── post ─────────
async function postStart(ctx: Ctx, p: Profile) {
  if (!(await requireOnboarded(ctx, p))) return;
  const block = await postBlock(ctx, p.id);
  if (block === "role") return void await ctx.tg.send(Number(p.tg_user_id), POST_ROLE_Q, { reply_markup: POST_ROLE_KB });
  if (block === "clinic") return await startClinic(ctx, p, "post");
  await setStep(ctx, Number(p.tg_user_id), "post");
  await ctx.tg.send(Number(p.tg_user_id), "Send your job in one message, any format. Include:\n• role (doctor / medical assistant / clinic assistant)\n• date and time\n• area\n• rate (a number)\n• clinic name and contact name\n\nExample:\n<i>Locum MO needed 12 Dec 9am-5pm at Klinik Mediviron Puchong. RM60/hr. Contact Dr Lim.</i>",
    { reply_markup: kb([[{ text: "📝 Use the form instead", web_app: `${ctx.env.WEB_URL}/#/post` }]]) });
}

/** D-45: 1-tap role for job posters, then post the held text (if any). */
async function onPostRole(ctx: Ctx, p: Profile, cq: Any, pick: string) {
  const tgId = Number(p.tg_user_id);
  const st = await getStep(ctx, tgId);
  const held = st?.step === "post_role" ? st.data : null;
  if (pick !== "clinic" && pick !== "supplier") {
    if (held) await clearStep(ctx, tgId);
    await ctx.tg.edit(tgId, cq.message.message_id, "Doctors, medical assistants and clinic assistants can't post jobs. You can:\n🔎 Find Jobs and apply in one tap\n🔔 Turn on Job Alerts\n🙋 Promote yourself in 🙋 Available to Work in the group");
    return;
  }
  await addPostRole(ctx, p, pick);
  await ctx.tg.edit(tgId, cq.message.message_id, pick === "clinic" ? "🏥 Posting for a clinic ✓" : "🛍 Supplier / event organiser ✓");
  if ((await postBlock(ctx, p.id)) === "clinic") return await startClinic(ctx, p, "post", held ?? undefined);   // D-46
  if (held?.text) { await clearStep(ctx, tgId); return await postHeld(ctx, p, held); }
  return await postStart(ctx, { ...p, role: p.role ?? pick });
}

/** Publish a job post that was held until the poster's role / clinic details were in place. */
async function postHeld(ctx: Ctx, p: Profile, held: Any) {
  const from = { id: Number(p.tg_user_id), first_name: p.display_name ?? "member", username: p.tg_username ?? undefined };
  return await handleIntake(ctx, { text: held.text, from, message_id: 0 }, { viaDm: true, kindHint: held.kindHint ?? undefined, roleHint: held.roleHint ?? undefined });
}

// ───────── my listings ─────────
async function myListings(ctx: Ctx, p: Profile) {
  const rows = await ctx.sql`select l.ref, l.status, (select count(*) from applications a where a.listing_id = l.id and a.status in ('applied','shortlisted'))::int n
      from listings l where l.poster_id = ${p.id} and l.status in ('open','pending_review','draft') order by l.created_at desc limit 10`;
  const tgId = Number(p.tg_user_id);
  if (!rows.length) return void await ctx.tg.send(tgId, "You have no open listings. Tap ✍️ Post a Job to create one.");
  await ctx.tg.send(tgId, "<b>Your open listings</b>", {
    reply_markup: kb(rows.map((r) => [{ text: `${r.ref} · ${r.status}${r.n ? ` · ${r.n} new` : ""}`, data: `my:${r.ref}` }])),
  });
}

async function manageListing(ctx: Ctx, p: Profile, ref: string) {
  const l = await cardRow(ctx, ref);
  const tgId = Number(p.tg_user_id);
  if (!l || l.poster_id !== p.id) return void await ctx.tg.send(tgId, "Listing not found.");
  if (l.status === "draft") return await askNextField(ctx, p, ref);
  const apps = await ctx.sql`select a.id, a.status, pr.cv_file_id, pr.display_name, pr.segment, pr.mdc_reg_no, pr.apc_no, pr.ca_cert_no, pr.apc_expiry, pr.rating_avg, pr.rating_count, pr.years_experience, pr.specialty
      from applications a join profiles pr on pr.id = a.applicant_id join listings l on l.id = a.listing_id
     where l.ref = ${ref} order by a.created_at`;
  await ctx.tg.send(tgId, renderCard(l), {
    reply_markup: kb([
      [{ text: "🔴 Mark filled", data: `ls:filled:${ref}` }, { text: "⚪ Cancel", data: `ls:cancelled:${ref}` }],
      [{ text: "📋 Open in app", web_app: `${ctx.env.WEB_URL}/#/my` }],
    ]),
  });
  for (const a of apps.filter((a) => a.status === "accepted")) {   // F0007: completion works from the bot, whatever the listing status
    await ctx.tg.send(tgId, `${applicantSummary(a as never)}\n\n✅ Accepted. After the job:`, {
      reply_markup: kb([[{ text: "✅ Job completed", data: `jd:c:${a.id}` }, { text: "🚫 No-show", data: `jd:n:${a.id}` }], [{ text: "🚩 Report", data: `rp:s:${a.id}` }]]) });
  }
  for (const a of apps.filter((a) => ["applied", "shortlisted"].includes(a.status))) {
    await ctx.tg.send(tgId, applicantSummary(a as never), {
      reply_markup: kb([[{ text: "✅ Accept", data: `acc:${a.id}` }, { text: "❌ Decline", data: `dec:${a.id}` }],
        ...(a.cv_file_id ? [[{ text: "📄 View CV", data: `cv:${a.id}` }]] : []), [{ text: "🚩 Report", data: `rp:s:${a.id}` }]]),
    });
  }
}

// ───────── alerts ─────────
async function alertsList(ctx: Ctx, p: Profile) {
  if (!(await requireOnboarded(ctx, p))) return;
  const rows = await ctx.sql`select ss.id, ss.role_needed, ss.active,
      coalesce((select string_agg(name, ', ') from regions where id = any(ss.district_ids)), (select string_agg(name, ', ') from regions where id = any(ss.state_ids)), 'Anywhere') places
      from saved_searches ss where profile_id = ${p.id} order by created_at`;
  const lines = rows.map((r, i) => `${i + 1}. ${ROLE_BTN[r.role_needed as "doctor" | "ca" | "ma"] ?? r.role_needed} · ${r.places}`);
  const buttons = rows.map((r, i) => [{ text: `🗑 Remove ${i + 1}`, data: `al:del:${r.id}` }]);
  if (rows.length < 5) buttons.push([{ text: "➕ Add alert", data: "al:add" }]);
  await ctx.tg.send(Number(p.tg_user_id), `<b>🔔 Your job alerts</b> (max 5 DMs a day)\n\n${lines.join("\n") || "No alerts yet."}`, { reply_markup: kb(buttons) });
}

async function alertDistricts(ctx: Ctx, chat: number, role: string, stateId: number) {
  const ds = await ctx.sql`select id, name from regions where parent_id = ${stateId} order by name`;
  if (ds.length <= 1) return await saveAlert(ctx, chat, role, stateId, 0);
  const rows: { text: string; data: string }[][] = [[{ text: "✅ Whole state", data: `al:d:${role}:${stateId}:0` }]];
  for (let i = 0; i < ds.length; i += 3) rows.push(ds.slice(i, i + 3).map((d) => ({ text: d.name, data: `al:d:${role}:${stateId}:${d.id}` })));
  await ctx.tg.send(chat, "Which area? (choose the whole state or one district)", { reply_markup: kb(rows) });
}

async function saveAlert(ctx: Ctx, chat: number, role: string, stateId: number, districtId: number) {
  const p = await profileByTg(ctx, chat);
  if (!p) return;
  const [{ n }] = await ctx.sql`select count(*)::int n from saved_searches where profile_id = ${p.id}`;
  if (n >= 5) return void await ctx.tg.send(chat, "You already have 5 alerts. Remove one first.");
  await ctx.sql`insert into saved_searches (profile_id, role_needed, state_ids, district_ids)
                values (${p.id}, ${role}::role_needed, ${stateId ? [stateId] : []}::int[], ${districtId ? [districtId] : []}::int[])`;
  await ctx.tg.send(chat, "✅ Alert saved. We'll DM you new matching jobs.", { reply_markup: MENU(ctx.env) });
}

// ───────── profile & privacy ─────────
async function profileView(ctx: Ctx, p: Profile) {
  if (!(await requireOnboarded(ctx, p))) return;
  await ctx.tg.send(Number(p.tg_user_id), `${applicantSummary(p)}\n📞 ${p.phone ? "Phone saved" : "No phone yet"}${p.apc_expiry ? `\n📅 APC valid until ${new Date(p.apc_expiry).toISOString().slice(0, 10)}` : ""}`,
    { reply_markup: kb([[{ text: "✏️ Edit profile", web_app: `${ctx.env.WEB_URL}/#/profile` }], [{ text: "🔐 Privacy", data: "pv:menu" }]]) });
}

async function privacyView(ctx: Ctx, p: Profile) {
  const c = await ctx.sql`select purpose, granted from consent_current where profile_id = ${p.id}`;
  const g = (k: string) => c.find((x) => x.purpose === k)?.granted ? "ON" : "OFF";
  await ctx.tg.send(Number(p.tg_user_id),
    `<b>🔐 Your privacy</b>\nNews about events and offers: ${g("marketing")}\nShare name, role and area with medical suppliers: ${g("third_party_sharing")}\n\nYou can download your data in the app, or delete your account here.`,
    { reply_markup: kb([
      [{ text: `News: turn ${g("marketing") === "ON" ? "OFF" : "ON"}`, data: `pv:mk:${g("marketing") === "ON" ? "n" : "y"}` }],
      [{ text: `Supplier sharing: turn ${g("third_party_sharing") === "ON" ? "OFF" : "ON"}`, data: `pv:tp:${g("third_party_sharing") === "ON" ? "n" : "y"}` }],
      [{ text: "⬇️ Download my data", web_app: `${ctx.env.WEB_URL}/#/privacy` }],
      [{ text: "🗑 Delete my account", data: "pv:del" }],
    ]) });
}

// ───────── admin ─────────
async function adminCommand(ctx: Ctx, tgId: number, cmd: string, _arg: string) {
  if (cmd === "/stats") {
    const [s] = await ctx.sql`select
      (select count(*) from listings where posted_at > now() - interval '7 days')::int posted_7d,
      (select count(*) from listings where status = 'open')::int open_now,
      (select count(*) from profiles where onboarded_at is not null)::int members,
      (select count(*) from saved_searches where active)::int alerts,
      (select count(*) from applications where created_at > now() - interval '7 days')::int applications_7d,
      (select count(*) from listings where filled_at > now() - interval '30 days')::int filled_30d,
      (select round(100.0 * count(*) filter (where decision = 'approve') / nullif(count(*),0), 1) from moderation_log where created_at > now() - interval '7 days') auto_approve_pct,
      (select count(*) from join_requests where status = 'declined' and created_at > now() - interval '7 days')::int joins_blocked_7d,
      (select count(*) from profiles where tg_started_bot and erased_at is null)::int started_bot,
      (select count(*) from profiles where phone is not null and erased_at is null)::int with_phone,
      (select count(*) from profiles where cv_file_id is not null)::int with_cv,
      (select count(distinct entity_id) from audit_log where action = 'onboard_link')::int via_onboard_links`;
    const mc = await ctx.tg.call<number>("getChatMemberCount", { chat_id: ctx.env.TG_GROUP_ID });
    if (mc.ok) (s as Record<string, unknown>).group_members = mc.result;
    return void await ctx.tg.send(tgId, `<b>📊 Stats</b>\n${Object.entries(s).map(([k, v]) => `${k}: ${v ?? 0}`).join("\n")}`);
  }
  if (cmd === "/queue") {
    const ls = await ctx.sql`select ref from listings where status = 'pending_review' order by created_at limit 10`;
    const ev = await ctx.sql`select id, ref, title from events where status = 'pending_review' order by created_at limit 10`;
    for (const l of ls) {
      const c = await cardRow(ctx, l.ref);
      if (c) await ctx.tg.send(tgId, renderCard(c), { reply_markup: kb([[{ text: "✅ Approve", data: `adm:ok:${l.ref}` }, { text: "⛔ Reject", data: `adm:rej:${l.ref}` }]]) });
    }
    for (const e of ev) await ctx.tg.send(tgId, `📅 ${e.ref} · ${esc(e.title)}`, { reply_markup: kb([[{ text: "✅ Approve", data: `adm:eok:${e.id}` }, { text: "⛔ Reject", data: `adm:erej:${e.id}` }]]) });
    const pr = await ctx.sql`select id, ref, coalesce(topic, 'promos') topic, left(text, 600) body from promos where status = 'pending' order by created_at limit 10`;
    for (const x of pr) await ctx.tg.send(tgId, `${x.topic === "events" ? "📅" : "🛍"} ${x.ref}\n\n${esc(x.body ?? "")}`,
      { reply_markup: kb([[{ text: "✅ Approve", data: `adm:pok:${x.id}` }, { text: "⛔ Reject", data: `adm:prej:${x.id}` }]]) });
    if (!ls.length && !ev.length && !pr.length) await ctx.tg.send(tgId, "Queue is empty. 🎉");
  }
}

async function onAdminCallback(ctx: Ctx, cq: Any, parts: string[]) {
  const tgId = cq.from.id;
  if (!ctx.env.TG_ADMIN_IDS.includes(tgId)) return void await ctx.tg.answer(cq.id, "Admins only.");
  const [, action, id, code] = parts;
  const chat = cq.message.chat.id, mid = cq.message.message_id;
  const m = await memberCallback(ctx, tgId, action, id);
  if (m !== null) return void await ctx.tg.edit(chat, mid, m);
  if (await onFeedbackAdmin(ctx, tgId, action, id)) return void await ctx.tg.answer(cq.id);
  if (await onReportAdmin(ctx, tgId, cq, action, id)) return;
  if (action === "ok") {
    const [l] = await ctx.sql`select id from listings where ref = ${id} and status = 'pending_review'`;
    if (l) { await publishListing(ctx, l.id); await audit(ctx, `admin:${tgId}`, "approve", "listing", id); }
    await ctx.tg.edit(chat, mid, `✅ ${id} approved`);
  } else if (action === "rej") {
    const codes = ["R1", "R2", "R4", "R5", "R6", "R7", "R9", "R10"];
    await ctx.tg.edit(chat, mid, `Reject ${id}: choose a reason`, { reply_markup: kb([codes.slice(0, 4), codes.slice(4)].map((r) => r.map((c) => ({ text: c, data: `adm:rc:${id}:${c}` })))) });
  } else if (action === "rc") {
    const [l] = await ctx.sql`update listings set status = 'rejected', rejection_code = ${code} where ref = ${id} returning poster_id`;
    const [p] = l ? await ctx.sql`select tg_user_id, tg_started_bot from profiles where id = ${l.poster_id}` : [];
    if (p?.tg_started_bot) await ctx.tg.send(Number(p.tg_user_id), `Your post ${id} was not published.\n${R_REPLY[code]}`);
    await audit(ctx, `admin:${tgId}`, "reject", "listing", id, { code });
    await ctx.tg.edit(chat, mid, `⛔ ${id} rejected (${code})`);
  } else if (action === "pok" || action === "prej") {
    const out = await decidePromo(ctx, tgId, id, action === "pok");
    if (cq.message.photo) await ctx.tg.call("editMessageCaption", { chat_id: chat, message_id: mid, caption: out });
    else await ctx.tg.edit(chat, mid, out);
  } else if (action === "eok" || action === "erej") {
    await ctx.sql`update events set status = ${action === "eok" ? "approved" : "rejected"}::event_status where id = ${id}`;
    if (action === "eok") { await syncEvent(ctx, id); await refreshCalendar(ctx); }
    await audit(ctx, `admin:${tgId}`, action, "event", id);
    await ctx.tg.edit(chat, mid, action === "eok" ? "✅ Event approved and posted" : "⛔ Event rejected");
  } else if (action === "vok" || action === "vrej") {   // D-53: buttons on old DMs; nothing to verify any more
    await ctx.tg.edit(chat, mid, "🪪 No admin check needed. Registration numbers are self-declared and passed to job providers.");
  }
}

// ───────── callbacks ─────────
async function onCallback(ctx: Ctx, cq: Any) {
  const data: string = cq.data ?? "";
  const parts = data.split(":");
  if (parts[0] === "j") { await onJoinCallback(ctx, cq, parts); return void await ctx.tg.answer(cq.id); }
  const p = await upsertTgProfile(ctx, cq.from, cq.message?.chat?.type === "private");
  const chat = cq.from.id;
  await ctx.tg.answer(cq.id);
  if (p.banned_at) return;
  switch (parts[0]) {
    case "c": return await onConsent(ctx, p, cq, parts[1], parts[2] === "y");
    case "pr": return await onPostRole(ctx, p, cq, parts[1]);
    case "rp": return await onReportCallback(ctx, p, cq, parts);   // D-58 reports
    case "fb":
      if (parts[1] === "new") return await startFeedback(ctx, p);
      await clearStep(ctx, Number(p.tg_user_id)); return void await ctx.tg.edit(Number(p.tg_user_id), cq.message.message_id, "Feedback cancelled.");
    case "seg": return await onSegment(ctx, p, cq, parts[1]);
    case "hs": return await onHomeState(ctx, p, cq, Number(parts[1]));
    case "fj":
      if (parts[1] === "r") return await statePicker(ctx, chat, "Choose a state", (id) => `fj:s:${parts[2]}:${id}:0`, { text: "🇲🇾 Anywhere", data: `fj:s:${parts[2]}:0:0` });
      return await findJobsList(ctx, chat, parts[2], Number(parts[3]), Number(parts[4]));
    case "ap": return await startApply(ctx, p, parts[1]);
    case "acc": case "dec":
      try { await decideApplication(ctx, parts[1], p, parts[0] === "acc"); await ctx.tg.edit(chat, cq.message.message_id, `${cq.message.text ?? ""}\n\n→ ${parts[0] === "acc" ? "✅ Accepted" : "❌ Declined"}`); }
      catch (e) { await ctx.tg.send(chat, esc(friendly(e))); }
      return;
    case "ls":
      try { await setListingStatus(ctx, parts[2], p.id, parts[1] as "filled" | "cancelled"); await ctx.tg.send(chat, `${parts[2]} marked ${parts[1]}. The card in the group was updated.`); }
      catch (e) { await ctx.tg.send(chat, esc(friendly(e))); }
      return;
    case "fc": case "fs": {   // D-52 fill check / survey
      const r = await onFillAnswer(ctx, p.id, parts[0], parts[1], parts[2]);
      await ctx.tg.edit(chat, cq.message.message_id, r.text, r.markup ? { reply_markup: r.markup } : {});
      if (r.askWhy) await setStep(ctx, chat, "fill_why", { ref: parts[2] });
      return;
    }
    case "jd":   // F0007: poster records the outcome of an accepted job
      try {
        await markOutcome(ctx, parts[2], p.id, parts[1] === "c" ? "completed" : "no_show");
        await ctx.tg.edit(chat, cq.message.message_id, `${cq.message.text ?? ""}\n\n→ ${parts[1] === "c" ? "✅ Marked completed" : "🚫 Marked no-show"}${parts[1] === "n" ? ". Use 🚩 Report if you want the admins to look into it." : ". You can rate them too."}`);
      } catch (e) { await ctx.tg.send(chat, esc(friendly(e))); }
      return;
    case "my": return await manageListing(ctx, p, parts[1]);
    case "apc": {   // D-48 Yes/No (old buttons apc:YYYY-12-31:ref still work)
      if (/^\d{4}-\d{2}-\d{2}$/.test(parts[1])) { await ctx.tg.edit(chat, cq.message.message_id, "🪪 APC active ✓"); return await onApcAnswer(ctx, p, true, Number(parts[1].slice(0, 4)), parts[2]); }
      await ctx.tg.edit(chat, cq.message.message_id, `🪪 APC active for ${parts[2]} → ${parts[1] === "y" ? "Yes" : "No"}`);
      return await onApcAnswer(ctx, p, parts[1] === "y", Number(parts[2]), parts[3]);
    }
    case "dx": {
      await ctx.tg.edit(chat, cq.message.message_id, `Experience → ${parts[1] === "0" ? "None yet" : `${parts[1]}${parts[1] === "10" ? "+" : ""} yr${parts[1] === "1" ? "" : "s"}`}`);
      return await onDsaExp(ctx, p, Number(parts[1]), parts[2]);
    }
    case "cv":
      if (parts[1] === "skip") { await clearStep(ctx, chat); await ctx.tg.send(chat, "No problem. You can add a CV any time with /cv.", { reply_markup: MENU(ctx.env) }); return void await askOptIns(ctx, p); }
      if (parts[1] === "del") {
        await ctx.sql`update profiles set cv_file_id = null, cv_file_name = null, cv_mime = null, cv_uploaded_at = null where id = ${p.id}`;
        await audit(ctx, String(chat), "cv_delete", "profile", p.id);
        return void await ctx.tg.send(chat, "🗑 Your CV was removed.");
      }
      try { await sendCv(ctx, parts[1], p, ctx.env.TG_ADMIN_IDS.includes(chat)); } catch (e) { await ctx.tg.send(chat, esc(friendly(e))); }
      return;
    case "fx": {
      const err = await applyFix(ctx, p, parts[1], parts[2], parts.slice(3).join(":"));
      if (err) return void await ctx.tg.send(chat, esc(err));
      return await askNextField(ctx, p, parts[1]);
    }
    case "al":
      if (parts[1] === "list") return await alertsList(ctx, p);
      if (parts[1] === "add") return void await ctx.tg.send(chat, "Alert for which jobs?", { reply_markup: kb([[{ text: ROLE_BTN.doctor, data: "al:r:doctor" }], [{ text: ROLE_BTN.ma, data: "al:r:ma" }], [{ text: ROLE_BTN.ca, data: "al:r:ca" }]]) });
      if (parts[1] === "r") return await statePicker(ctx, chat, "Which state?", (id) => `al:s:${parts[2]}:${id}`, { text: "🇲🇾 Anywhere", data: `al:d:${parts[2]}:0:0` });
      if (parts[1] === "s") return Number(parts[3]) ? await alertDistricts(ctx, chat, parts[2], Number(parts[3])) : await saveAlert(ctx, chat, parts[2], 0, 0);
      if (parts[1] === "d") return await saveAlert(ctx, chat, parts[2], Number(parts[3]), Number(parts[4]));
      if (parts[1] === "del") { await ctx.sql`delete from saved_searches where id = ${parts[2]} and profile_id = ${p.id}`; return await alertsList(ctx, p); }
      return;
    case "rv": {
      const stars = Number(parts[2]);
      try {
        await ctx.sql`insert into reviews (application_id, rater_id, stars) values (${parts[1]}, ${p.id}, ${stars}) on conflict do nothing`;
        await ctx.tg.edit(chat, cq.message.message_id, `Thanks! You rated ${"⭐".repeat(stars)}. Add a comment in the app if you like.`);
      } catch (e) { await ctx.tg.send(chat, esc(friendly(e))); }
      return;
    }
    case "pv":
      if (parts[1] === "menu") return await privacyView(ctx, p);
      if (parts[1] === "mk") { await recordConsent(ctx, p.id, "marketing", parts[2] === "y", "telegram", NOTICE_VERSION); return await privacyView(ctx, p); }
      if (parts[1] === "tp") { await recordConsent(ctx, p.id, "third_party_sharing", parts[2] === "y", "telegram", NOTICE_VERSION); return await privacyView(ctx, p); }
      if (parts[1] === "del") {
        if (parts[2] !== "yes") return void await ctx.tg.send(chat, "Delete your account? Your open listings will be cancelled and your details removed. This cannot be undone.",
          { reply_markup: kb([[{ text: "Yes, delete", data: "pv:del:yes" }, { text: "Keep my account", data: "pv:menu" }]]) });
        const open = await ctx.sql`select ref from listings where poster_id = ${p.id} and status = 'open'`;
        await ctx.sql`select fn_erase_profile(${p.id})`;
        for (const l of open) await syncCard(ctx, l.ref);
        return void await ctx.tg.send(chat, "Your account was deleted. Thank you for using LocumJom.", { reply_markup: { remove_keyboard: true } });
      }
      return;
    case "adm": return await onAdminCallback(ctx, cq, parts);
  }
}

export { cardKeyboard };
