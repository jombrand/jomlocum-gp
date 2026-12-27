// End-to-end: real Postgres (TEST_DB_URL) + fake Telegram (records every Bot API call).
// Run: TEST_DB_URL=postgres://… deno test -A tests/e2e.test.ts   (scripts/test_all.sh sets it up)
import { assert, assertEquals } from "jsr:@std/assert@1";
import postgres from "npm:postgres@3.4.5";
import { Tg } from "../_shared/tg.ts";
import type { Ctx } from "../_shared/service.ts";
import type { Env } from "../_shared/env.ts";
import { handleUpdate } from "../bot/handler.ts";
import { handleApi } from "../api/handler.ts";
import { runTick, announceOnboard } from "../cron/handler.ts";
import { runWeekly } from "../cron/weekly.ts";
import { adminWatch } from "../cron/admin_watch.ts";
import { buildInitData } from "../_shared/auth.ts";

const DB = Deno.env.get("TEST_DB_URL");
const GROUP = -1001234567890;
const ADMIN = 999;
const env: Env = {
  TG_BOT_TOKEN: "1:TEST", TG_BOT_USERNAME: "GPLocumJomBot", TG_WEBHOOK_SECRET: "s", TG_GROUP_ID: GROUP, TG_GROUP_USERNAME: "malaysiaGP",
  TG_ADMIN_IDS: [ADMIN], SESSION_SECRET: "sess", CRON_SECRET: "c", INTAKE_DRY_RUN: false, JOIN_DRY_RUN: false, WEB_URL: "https://app.test",
  PRIVACY_URL: "https://app.test/#/privacy", DB_URL: DB ?? "",
};

type Call = { method: string; body: Record<string, any> };
function fakeTg() {
  const calls: Call[] = [];
  let mid = 1000;
  const f = (async (url: string, init: RequestInit) => {
    const method = String(url).split("/").pop()!;
    const body = JSON.parse(String(init.body));
    calls.push({ method, body });
    const result = method === "sendMessage" ? { message_id: ++mid } : true;
    return new Response(JSON.stringify({ ok: true, result }));
  }) as typeof fetch;
  return { tg: new Tg(env.TG_BOT_TOKEN, f, 0), calls };
}

let upd = 1;
const user = (id: number, first_name: string) => ({ id, is_bot: false, first_name, username: `u${id}` });
const dm = (u: ReturnType<typeof user>, text: string, extra: Record<string, unknown> = {}) =>
  ({ update_id: upd++, message: { message_id: upd, from: u, chat: { id: u.id, type: "private" }, date: 0, text, ...extra } });
const cb = (u: ReturnType<typeof user>, data: string, mid = 1) =>
  ({ update_id: upd++, callback_query: { id: String(upd), from: u, data, message: { message_id: mid, chat: { id: u.id, type: "private" }, text: "x" } } });
const groupMsg = (u: ReturnType<typeof user>, thread: number, text: string) =>
  ({ update_id: upd++, message: { message_id: 500 + upd, from: u, chat: { id: GROUP, type: "supergroup" }, message_thread_id: thread, is_topic_message: true, date: 0, text } });

const lastTo = (calls: Call[], chat: number) => [...calls].reverse().find((c) => c.method === "sendMessage" && c.body.chat_id === chat);
const btns = (c?: Call): { text: string; callback_data?: string; url?: string }[] => (c?.body.reply_markup?.inline_keyboard ?? []).flat();

Deno.test({ name: "e2e: onboarding → intake → card → alert → apply → accept → filled → review → web api", ignore: !DB, sanitizeResources: false, sanitizeOps: false }, async () => {
  const sql = postgres(DB!, { prepare: false, max: 2, types: { bigint: postgres.BigInt }, transform: { undefined: null }, onnotice: () => {} });
  const { tg, calls } = fakeTg();
  const ctx: Ctx = { sql: sql as any, tg, env, now: () => new Date("2026-12-06T04:00:00Z") };
  await sql`insert into tg_topics values ('intake', ${GROUP}, 10, '✍️ Post Locum Job Listings'), ('doctor', ${GROUP}, 11, '🩺 Find Doctor Locum Jobs'),
            ('ca', ${GROUP}, 12, '🧑‍⚕️ Find Clinic Assistant Locum Jobs'), ('hiring', ${GROUP}, 13, '📋 View Hiring Listings'), ('events', ${GROUP}, 14, '📅 Medical Events'),
            ('hiring_post', ${GROUP}, 15, '💼 Post Hiring Ads'), ('locums', ${GROUP}, 16, '🙋 Available to Work (Promote Yourself)'),
            ('promos', ${GROUP}, 18, '🛍 Suppliers New Catalog & Promos')`;
  const [sel] = await sql`select id from regions where slug = 'selangor' and level = 1`;

  // 1. Doctor onboards via bot: /start → consent ×3 → segment → state → alert auto-created → shares phone
  const dr = user(2001, "Aisyah");
  await handleUpdate(ctx, dm(dr, "/start"));
  assert(btns(lastTo(calls, dr.id)).some((b) => b.callback_data === "c:platform_use:y"), JSON.stringify(calls.slice(-3)).slice(0, 600));
  await handleUpdate(ctx, cb(dr, "c:platform_use:y"));
  await handleUpdate(ctx, cb(dr, "c:marketing:n"));
  await handleUpdate(ctx, cb(dr, "c:third_party_sharing:n"));
  await handleUpdate(ctx, cb(dr, "seg:gp"));
  await handleUpdate(ctx, cb(dr, `hs:${sel.id}`));
  const [ss] = await sql`select count(*)::int n from saved_searches s join profiles p on p.id = s.profile_id where p.tg_user_id = ${dr.id}`;
  assertEquals(ss.n, 1, "auto alert for home state");
  await handleUpdate(ctx, dm(dr, "", { contact: { user_id: dr.id, phone_number: "+60123456789" } }));
  const [cons] = await sql`select count(*)::int n from consent_log c join profiles p on p.id = c.profile_id where p.tg_user_id = ${dr.id}`;
  assertEquals(cons.n, 3);

  // 2. Clinic member (never started bot) posts in ✍️ intake topic → raw deleted → card in 🩺 topic → poster pinged with deep link
  const clinic = user(3001, "Klinik Senyum");
  // D-45: only clinics post jobs → this member registered as a clinic (e.g. on the web) but never started the bot
  await sql`insert into profiles (tg_user_id, role, segment, display_name) values (${clinic.id}, 'clinic', 'clinic_provider', 'Klinik Senyum')`;
  await sql`select fn_save_clinic(id, 'Klinik Senyum', '03-8000 1234', 'admin@senyum.my') from profiles where tg_user_id = ${clinic.id}`;
  calls.length = 0;
  await handleUpdate(ctx, groupMsg(clinic, 10, `URGENT LOCUM DOCTOR NEEDED
📍 Klinik Senyum, Puchong
📅 12 & 13 Dec, 9am-6pm
💰 RM40/hr or 40% whichever higher
Contact: Dr Lim 012-345 6789`));
  assert(calls.some((c) => c.method === "deleteMessage"), "raw post deleted");
  const card = calls.find((c) => c.method === "sendMessage" && c.body.message_thread_id === 11);
  assert(card, "card posted to doctor topic");
  assert(card!.body.text.includes("🟢 OPEN") && card!.body.text.includes("Klinik Senyum"), card!.body.text);
  assert(!card!.body.text.includes("345 6789"), "phone stripped from card (Phase B)");
  const ref = /V\d{4}/.exec(card!.body.text)![0];
  assertEquals(calls.filter((c) => c.method === "sendMessage" && String(c.body.text).includes(ref) && String(c.body.text).includes("🟢 OPEN") && c.body.chat_id === GROUP).length, 1, "one card only (📰 feed dropped)");
  const ping = calls.find((c) => c.method === "sendMessage" && c.body.message_thread_id === 10);
  assert(btns(ping).some((b) => b.url?.includes(`start=mg_${ref}`)), "poster deep link");
  const [conduct] = await sql`select basis from consent_log c join profiles p on p.id = c.profile_id where p.tg_user_id = ${clinic.id}`;
  assertEquals(conduct.basis, "conduct");

  // 3. Alert DM delivered to matching doctor
  const alert = lastTo(calls, dr.id);
  assert(alert?.body.text.includes("New job matching your alert"), "alert sent");

  // 4. Doctor applies (needs APC first) → poster not started bot yet → application stored
  calls.length = 0;
  await handleUpdate(ctx, cb(dr, `ap:${ref}`));
  const apcQ = lastTo(calls, dr.id)!;   // D-48: "APC still active this year?" Yes/No
  assert(apcQ.body.text.includes("APC still active") && btns(apcQ).some((b) => b.callback_data === `apc:y:2026:${ref}`) && btns(apcQ).some((b) => b.callback_data === `apc:n:2026:${ref}`), JSON.stringify(apcQ.body));
  await handleUpdate(ctx, dm(dr, "maybe"));
  assert(lastTo(calls, dr.id)!.body.text.includes("tap ✅ Yes or ❌ No"), "only yes/no accepted");
  await handleUpdate(ctx, cb(dr, `apc:y:2026:${ref}`));
  const [apcP] = await sql`select apc_expiry::text d from profiles where tg_user_id = ${dr.id}`;
  assertEquals(apcP.d, "2026-12-31", "Yes = active to 31 Dec");
  assert(calls.some((c) => c.body.chat_id === dr.id && String(c.body.text).includes("notified them in the group")), "applicant told poster was nudged");
  const nudge = calls.find((c) => c.method === "sendMessage" && c.body.reply_parameters && String(c.body.text).includes(ref));
  assert(nudge, "poster nudged in group under the card");
  assert(nudge!.body.text.includes(`tg://user?id=${clinic.id}`) && btns(nudge).some((b) => b.url?.includes(`start=mg_${ref}`)), "nudge mentions poster + deep link");
  assert(!String(nudge!.body.text).includes("345 6789"), "no contact in nudge");
  const [{ applicant_nudged_at }] = await sql`select applicant_nudged_at from listings where ref = ${ref}`;
  assert(applicant_nudged_at, "nudge throttle stamped");

  // 4b. D-36: optional CV prompt after applying → bad file rejected → PDF saved
  assert(calls.some((c) => c.body.chat_id === dr.id && String(c.body.text).includes("(Optional) Upload your CV/Resume for better locum request approval chance")), "CV prompt shown");
  await handleUpdate(ctx, dm(dr, "", { document: { file_id: "EXE1", file_name: "x.exe", mime_type: "application/x-msdownload", file_size: 10 } }));
  assert(lastTo(calls, dr.id)!.body.text.includes("PDF, Word"), "non-CV file rejected");
  await handleUpdate(ctx, dm(dr, "", { document: { file_id: "CVPDF1", file_name: "dr_cv.pdf", mime_type: "application/pdf", file_size: 120000 } }));
  assert(lastTo(calls, dr.id)!.body.text.includes("CV saved"), "CV saved");
  const [cvp] = await sql`select cv_file_id from profiles where tg_user_id = ${dr.id}`;
  assertEquals(cvp.cv_file_id, "CVPDF1");

  // 5. Clinic taps deep link → onboards → sees listing + applicant → accepts → contacts exchanged
  calls.length = 0;
  await handleUpdate(ctx, dm(clinic, `/start mg_${ref}`));
  await handleUpdate(ctx, cb(clinic, "c:platform_use:y"));
  await handleUpdate(ctx, cb(clinic, "c:marketing:y"));
  await handleUpdate(ctx, cb(clinic, "c:third_party_sharing:n"));
  await handleUpdate(ctx, cb(clinic, "seg:clinic_manager"));
  await handleUpdate(ctx, cb(clinic, `hs:${sel.id}`));
  const accBtn = calls.flatMap((c) => btns(c)).find((b) => b.callback_data?.startsWith("acc:"));
  assert(accBtn, "applicant shown with Accept button after deep link");
  const cvBtn = calls.flatMap((c) => btns(c)).find((b) => b.callback_data?.startsWith("cv:"));
  assert(cvBtn && calls.some((c) => String(c.body.text).includes("📄 CV attached")), "poster sees CV attached + View CV");
  await handleUpdate(ctx, cb(dr, cvBtn!.callback_data!));
  assert(!calls.some((c) => c.method === "sendDocument" && c.body.chat_id === dr.id), "non-poster cannot pull CV");
  await handleUpdate(ctx, cb(clinic, cvBtn!.callback_data!));
  const docSent = calls.find((c) => c.method === "sendDocument" && c.body.chat_id === clinic.id);
  assertEquals(docSent?.body.document, "CVPDF1", "poster receives CV document");
  calls.length = 0;
  await handleUpdate(ctx, cb(clinic, accBtn!.callback_data!));
  assert(lastTo(calls, dr.id)!.body.text.includes("you were accepted"));
  assert(calls.some((c) => c.body.chat_id === clinic.id && String(c.body.text).includes("+60123456789")), "clinic gets locum phone");

  // 6. Mark filled → card edited in place (not reposted)
  calls.length = 0;
  await handleUpdate(ctx, cb(clinic, `ls:filled:${ref}`));
  const edit = calls.find((c) => c.method === "editMessageText" && c.body.chat_id === GROUP);
  assert(edit?.body.text.includes("🔴 FILLED"), "card edited to FILLED");
  assert(!calls.some((c) => c.method === "sendMessage" && c.body.chat_id === GROUP), "no repost");

  // 7. Review prompt after job date; both rate
  await sql`update listing_slots set slot_date = slot_date - 30 from listings l where l.id = listing_id and l.ref = ${ref}`;
  calls.length = 0;
  const tick = await runTick(ctx);
  assertEquals(tick.review_prompts, 1);
  const rv = btns(lastTo(calls, dr.id)).find((b) => b.callback_data?.endsWith(":5"))!;
  await handleUpdate(ctx, cb(dr, rv.callback_data!));
  const [rating] = await sql`select o.rating_count from profiles o where tg_user_id = ${clinic.id}`;
  assertEquals(rating.rating_count, 1);

  // 8. D-57 spam in intake → ban + block + all messages removed at once; admins get a summary (why + the message) with Unban
  const spammer = user(4001, "Ali");
  await handleUpdate(ctx, groupMsg(spammer, 10, "Earn RM5000 passive income with crypto! Call 012-345 6789"));
  const sban = calls.find((c) => c.method === "banChatMember" && c.body.user_id === spammer.id);
  assert(sban && sban.body.revoke_messages === true, "spammer banned at once, messages revoked");
  assertEquals((await sql`select count(*)::int n from banned_tg_users where tg_user_id = ${spammer.id}`)[0].n, 1, "spammer blocked");
  const fyi = lastTo(calls, ADMIN)!;
  assert(btns(fyi).some((b) => b.callback_data === `adm:uub:${spammer.id}`), "admin FYI with Unban");
  assert(fyi.body.text.includes("Why:") && fyi.body.text.includes("spam") && fyi.body.text.includes("passive income"), "admin sees why + the message");
  assert(!fyi.body.text.includes("345 6789"), "message in the admin summary is redacted");

  // 8b. D-57 strikes: 3 strikes → admin decides (no auto ban); Extend → one final chance, silent; next breach → automatic ban
  const striker = user(4002, "Bob");
  const badMsg = (i: number) => groupMsg(striker, 10, `Need doctor locum, patient name Ahmad case ${i}`);
  for (let i = 0; i < 3; i++) await handleUpdate(ctx, badMsg(i));
  assert(!calls.some((c) => c.method === "banChatMember" && c.body.user_id === striker.id), "3 strikes do not ban by themselves");
  const rev = lastTo(calls, ADMIN)!;
  assert(rev.body.text.includes("3 strikes"), "admin review DM");
  assert(rev.body.text.includes("Strike history") && rev.body.text.includes("patient or IC details") && rev.body.text.includes("case 2"), "review lists strikes + the messages");
  assert(btns(rev).some((b) => b.callback_data === `adm:sb:${striker.id}`) && btns(rev).some((b) => b.callback_data === `adm:sx:${striker.id}`), "Ban + Extend buttons");
  const before = calls.length;
  await handleUpdate(ctx, cb(user(ADMIN, "Ame"), `adm:sx:${striker.id}`, 77));
  assert(calls.slice(before).every((c) => !(c.method === "sendMessage" && c.body.chat_id === striker.id)), "no message to the member on extension");
  assertEquals((await sql`select final_chance from profiles where tg_user_id = ${striker.id}`)[0].final_chance, true);
  await handleUpdate(ctx, badMsg(9));
  const fban = calls.find((c) => c.method === "banChatMember" && c.body.user_id === striker.id);
  assert(fban && fban.body.revoke_messages === true, "breach on the final chance bans automatically");
  const fyi2 = lastTo(calls, ADMIN)!;
  assert(fyi2.body.text.includes("final chance") && fyi2.body.text.includes("case 9") && fyi2.body.text.includes("Strike history"), "auto-ban summary: why, trigger message, history");
  const striker2 = user(4003, "Cara");
  for (let i = 0; i < 3; i++) await handleUpdate(ctx, groupMsg(striker2, 10, `Need doctor locum, patient name Siti case ${i}`));
  await handleUpdate(ctx, cb(user(ADMIN, "Ame"), `adm:sb:${striker2.id}`, 78));
  assert(calls.some((c) => c.method === "banChatMember" && c.body.user_id === striker2.id && c.body.revoke_messages === true), "admin Ban = ban + remove messages");

  // 9. Missing rate → draft + DM fix flow (poster started bot) → publish
  calls.length = 0;
  await handleUpdate(ctx, groupMsg(clinic, 10, "Need Clinic Assistant locum at Smile Medical Studio Cheras 20 Dec full day. Rate negotiable"));
  assert(lastTo(calls, clinic.id)!.body.text.includes("rate as a number"), "asked for rate");
  await handleUpdate(ctx, dm(clinic, "RM100/day"));
  const caCard = calls.find((c) => c.method === "sendMessage" && c.body.message_thread_id === 12);
  assert(caCard?.body.text.includes("RM100/day"), "Clinic Assistant card published after fix");

  // 9b. Hiring ad posted by a member in 💼 Post Hiring Ads (Medical) → P card in 📋 View Hiring Listings, raw deleted
  calls.length = 0;
  await handleUpdate(ctx, groupMsg(clinic, 15, "Klinik Senyum Puchong Selangor needs a full-time doctor, basic RM6000/month. Contact Dr Lim"));
  assert(calls.some((c) => c.method === "deleteMessage"), "raw hiring post deleted");
  const pCard = calls.find((c) => c.method === "sendMessage" && c.body.message_thread_id === 13 && /HIRING/.test(c.body.text));
  assert(pCard?.body.text.includes("RM6,000/month") || pCard?.body.text.includes("RM6000/month"), "P card in hiring topic: " + pCard?.body.text);

  // 10. Off-topic member message in a job topic → deleted
  calls.length = 0;
  await handleUpdate(ctx, groupMsg(dr, 11, "anyone know a good lab?"));
  assert(calls.some((c) => c.method === "deleteMessage"));

  // 9c. 🙋 Available to Work: template post → A card in the same topic
  calls.length = 0;
  await handleUpdate(ctx, groupMsg(dr, 16, `AVAILABLE FOR LOCUM
Role: Doctor
Name: Dr Aisyah
Area: Petaling Jaya, Selangor
Date: 27/12/2026
Time: full day
Rate: RM45/hr
APC valid until: 31/12/2027`));
  const aCard = calls.find((c) => c.method === "sendMessage" && c.body.message_thread_id === 16 && /AVAILABLE TO WORK/.test(c.body.text));
  assert(aCard, "A card in Available to Work: " + JSON.stringify(calls.map((c) => [c.method, c.body.message_thread_id, String(c.body.text ?? "").slice(0, 60)])));

  // 9d. 🛍 Promo: queued for admin → approve → posted in promos topic with ref S0001
  calls.length = 0;
  const sup = user(6001, "Dentsply Rep");
  await handleUpdate(ctx, groupMsg(sup, 18, "PROMO\nCompany: Smile Supplies\nOffer: 20% off composite kits\nValid until: 31/12/2026\nHow to order: https://smile.example"));
  assert(calls.some((c) => c.method === "deleteMessage"), "raw promo deleted");
  const ask = lastTo(calls, ADMIN);
  const ok = btns(ask).find((b) => b.callback_data?.startsWith("adm:pok:"));
  assert(ok, "admin got approve button");
  assert(!calls.some((c) => c.method === "sendMessage" && c.body.message_thread_id === 18 && /SUPPLIER PROMO/.test(c.body.text)), "not posted before approval");
  await handleUpdate(ctx, { update_id: upd++, callback_query: { id: "p1", from: { id: ADMIN, is_bot: false, first_name: "A" }, data: ok!.callback_data,
    message: { message_id: 77, chat: { id: ADMIN, type: "private" }, text: "x" } } });
  const promo = calls.find((c) => c.method === "sendMessage" && c.body.message_thread_id === 18 && /SUPPLIER PROMO/.test(c.body.text));
  assert(promo?.body.text.includes("S0001") && promo.body.text.includes("smile.example"), "approved promo posted with link");

  // 9e. 📅 group event: "/event" typed in the topic is NOT queued (hint instead); a full post → approve → topic + web events page
  calls.length = 0;
  await handleUpdate(ctx, groupMsg(sup, 14, "/event"));
  assert(!btns(lastTo(calls, ADMIN)).some((b) => b.callback_data?.startsWith("adm:pok:")), "command not queued for admin");
  calls.length = 0;
  await handleUpdate(ctx, groupMsg(sup, 14, "EVENT\nTitle: Implant Day\nDate: next Saturday\nVenue: KL\nFee: Free"));
  assert(!btns(lastTo(calls, ADMIN)).some((b) => b.callback_data?.startsWith("adm:pok:")), "free-text date not queued");
  calls.length = 0;
  await handleUpdate(ctx, groupMsg(sup, 14, "EVENT\nTitle: Composite Masterclass 2027\nDate: 20/1/2027\nTime: 9am - 5pm\nVenue: Hotel Bangi, Selangor\nFee: RM350"));
  const eok = btns(lastTo(calls, ADMIN)).find((b) => b.callback_data?.startsWith("adm:pok:"));
  assert(eok, "event queued for admin");
  await handleUpdate(ctx, { update_id: upd++, callback_query: { id: "p2", from: { id: ADMIN, is_bot: false, first_name: "A" }, data: eok!.callback_data,
    message: { message_id: 78, chat: { id: ADMIN, type: "private" }, text: "x" } } });
  const [gev] = await sql`select title, status, to_char(starts_at at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD HH24:MI') s, tg_message_id from events where title like 'Composite Masterclass%'`;
  assertEquals(gev?.status, "approved"); assertEquals(gev.s, "2027-01-20 09:00"); assert(gev.tg_message_id, "linked to the topic post (no duplicate card)");
  assertEquals((await sql`select count(*)::int n from public_events where title like 'Composite Masterclass%' and fee_sen = 35000 and venue like 'Hotel Bangi%'`)[0].n, 1, "visible to web app with fee + venue");

  // 9f. 💬 Feedback: private member → admins → admin replies via bot (admin never exposed); works before sign-up
  calls.length = 0;
  const fbUser = user(6101, "Nurul");
  await handleUpdate(ctx, dm(fbUser, "/start fb"));
  assert(lastTo(calls, 6101)?.body.text.includes("Write your feedback"), "feedback prompt, no sign-up wall");
  await handleUpdate(ctx, dm(fbUser, "The Apply button does nothing on my phone"));
  assert(lastTo(calls, 6101)?.body.text.includes("Sent privately"), "member told it's private");
  const fa = lastTo(calls, ADMIN);
  assert(fa?.body.text.includes("The Apply button does nothing"), "admin got it");
  const rb = btns(fa).find((b) => b.callback_data?.startsWith("adm:fbr:"))!;
  await handleUpdate(ctx, cb(user(ADMIN, "Ame"), rb.callback_data!, 89));
  await handleUpdate(ctx, dm(user(ADMIN, "Ame"), "Thanks! Fixed now, please try again."));
  const back = lastTo(calls, 6101);
  assert(back?.body.text.includes("Reply from LocumJom admin") && back.body.text.includes("Fixed now"), "reply relayed by the bot");
  assertEquals((await sql`select status from feedback where tg_user_id = 6101`)[0].status, "replied");
  assert(!calls.some((c) => c.body.chat_id === 6101 && JSON.stringify(c.body).includes(String(ADMIN))), "admin id never shown to the member");

  // 10b. Dry run: join requests + group posts are logged only — zero Telegram calls
  calls.length = 0;
  ctx.env.INTAKE_DRY_RUN = true; ctx.env.JOIN_DRY_RUN = true;
  await handleUpdate(ctx, { update_id: upd++, chat_join_request: { chat: { id: GROUP }, from: { id: 5101, is_bot: true, first_name: "x" }, user_chat_id: 5101, date: 0 } });
  await handleUpdate(ctx, groupMsg(clinic, 10, "Need locum doctor Sat 26/12 9-6 Puchong RM40/hr Klinik Senyum Dr Lim"));
  ctx.env.INTAKE_DRY_RUN = false; ctx.env.JOIN_DRY_RUN = false;
  assertEquals(calls.length, 0, "dry run touched Telegram: " + calls.map((c) => c.method).join(","));
  const [djr] = await sql`select status, reasons from join_requests where tg_user_id = 5101`;
  assertEquals(djr.status, "pending"); assert(djr.reasons.some((r: string) => r.startsWith("dry_run:")));

  // 10c. D-34 member management: /joins → approve; /ban + /unban; unanswered challenge expires after 24 h
  calls.length = 0;
  const jUser = { id: 5301, is_bot: false, first_name: "فرح" } as ReturnType<typeof user>;   // non-Latin name + no username → role pick, not auto-approved
  await handleUpdate(ctx, { update_id: upd++, chat_join_request: { chat: { id: GROUP }, from: jUser, user_chat_id: jUser.id, date: 0 } });
  const [jr1] = await sql`select id, status from join_requests where tg_user_id = 5301`;
  assertEquals(jr1.status, "challenged");
  await handleUpdate(ctx, dm(user(ADMIN, "Ame"), "/joins"));
  const jl = lastTo(calls, ADMIN);
  assert(btns(jl).some((b) => b.callback_data === `adm:jok:${jr1.id}`), "join listed with approve button");
  await handleUpdate(ctx, cb(user(ADMIN, "Ame"), `adm:jok:${jr1.id}`, 88));
  assert(calls.some((c) => c.method === "approveChatJoinRequest" && c.body.user_id === 5301));
  assertEquals((await sql`select status from join_requests where id = ${jr1.id}`)[0].status, "approved");
  await handleUpdate(ctx, dm(user(ADMIN, "Ame"), "/ban 5301 spam DMs"));
  assert(calls.some((c) => c.method === "banChatMember" && c.body.user_id === 5301));
  assertEquals((await sql`select reason from banned_tg_users where tg_user_id = 5301`)[0].reason, "spam DMs");
  await handleUpdate(ctx, dm(user(ADMIN, "Ame"), "/unban 5301"));
  assert(calls.some((c) => c.method === "unbanChatMember" && c.body.user_id === 5301));
  assertEquals((await sql`select count(*)::int n from banned_tg_users where tg_user_id = 5301`)[0].n, 0);
  await handleUpdate(ctx, dm(user(5302, "NotAdmin"), "/ban 5301"));
  assertEquals((await sql`select count(*)::int n from banned_tg_users where tg_user_id = 5301`)[0].n, 0, "non-admin cannot ban");
  const stale = { id: 5303, is_bot: false, first_name: "スロー" } as ReturnType<typeof user>;
  await handleUpdate(ctx, { update_id: upd++, chat_join_request: { chat: { id: GROUP }, from: stale, user_chat_id: stale.id, date: 0 } });
  await sql`update join_requests set status = 'challenged', score = 30, created_at = now() - interval '25 hours' where tg_user_id = 5303`;
  const jt = await runTick(ctx);
  assertEquals(jt.joins_expired, 1, JSON.stringify(jt));
  assert(calls.some((c) => c.method === "declineChatJoinRequest" && c.body.user_id === 5303));

  // 11. Join request (D-42): bot declined; clean profile approved at once + welcome DM; unusual name → role pick → approved
  calls.length = 0;
  await handleUpdate(ctx, { update_id: upd++, chat_join_request: { chat: { id: GROUP }, from: { id: 5001, is_bot: true, first_name: "x" }, user_chat_id: 5001, date: 0 } });
  assert(calls.some((c) => c.method === "declineChatJoinRequest"));
  const human = user(5002, "Dr Tan");
  await handleUpdate(ctx, { update_id: upd++, chat_join_request: { chat: { id: GROUP }, from: human, user_chat_id: human.id, date: 0 } });
  assert(calls.some((c) => c.method === "approveChatJoinRequest" && c.body.user_id === human.id), "clean profile approved at once");
  assert(btns(lastTo(calls, human.id)).some((b) => b.url?.includes("start=onb")), "welcome DM with Start");
  const odd = { id: 5003, is_bot: false, first_name: "陈" };
  await handleUpdate(ctx, { update_id: upd++, chat_join_request: { chat: { id: GROUP }, from: odd, user_chat_id: odd.id, date: 0 } });
  assert(!calls.some((c) => c.method === "approveChatJoinRequest" && c.body.user_id === odd.id), "unusual profile is checked first");
  const role = btns(lastTo(calls, odd.id)).find((b) => b.callback_data?.endsWith(":doctor"))!;
  await handleUpdate(ctx, cb(odd as never, role.callback_data!));
  assert(calls.some((c) => c.method === "approveChatJoinRequest" && c.body.user_id === odd.id), "role pick approves (no captcha step)");
  // D-57: role list has "New to CA", no "None of these"
  const odd2 = { id: 5004, is_bot: false, first_name: "李" };
  await handleUpdate(ctx, { update_id: upd++, chat_join_request: { chat: { id: GROUP }, from: odd2, user_chat_id: odd2.id, date: 0 } });
  const opts = btns(lastTo(calls, odd2.id));
  assert(opts.some((b) => b.callback_data?.endsWith(":new_ca") && b.text.includes("New to CA")), "New to CA offered");
  assert(!opts.some((b) => b.callback_data?.endsWith(":other")), "no 'None of these'");
  await handleUpdate(ctx, cb(odd2 as never, opts.find((b) => b.callback_data?.endsWith(":new_ca"))!.callback_data!));
  assert(calls.some((c) => c.method === "approveChatJoinRequest" && c.body.user_id === odd2.id), "New to CA is approved");

  // 11b. D-58 two-way reports: applicant reports the clinic → admin DM → ask reply (24 h) → reply → restrict → lift → announce (notice posted)
  const adm = user(ADMIN, "Ame");
  const [appRow] = await sql`select a.id from applications a join profiles p on p.id = a.applicant_id where p.tg_user_id = ${dr.id} order by a.created_at desc limit 1`;
  calls.length = 0;
  await handleUpdate(ctx, dm(dr, "/report"));
  const pick = btns(lastTo(calls, dr.id)).find((b) => b.callback_data === `rp:s:${appRow.id}`);
  assert(pick, "report: pick the job");
  await handleUpdate(ctx, cb(dr, pick!.callback_data!));
  await handleUpdate(ctx, cb(dr, `rp:r:${appRow.id}:lp`));
  await handleUpdate(ctx, dm(dr, "Clinic has not paid me for the 3 days worked in November."));
  const rfq = btns(lastTo(calls, ADMIN)).find((b) => b.callback_data?.startsWith("adm:rfq:"))!;
  assert(rfq, "admin gets report with 'ask reply'");
  const rfId = rfq.callback_data!.split(":")[2];
  assert(!JSON.stringify(lastTo(calls, ADMIN)!.body).includes("0123"), "no phone in admin DM");
  calls.length = 0;
  await handleUpdate(ctx, cb(adm, rfq.callback_data!, 91));
  assert(btns(lastTo(calls, clinic.id)).some((b) => b.callback_data === `rp:ans:${rfId}`), "subject offered right of reply");
  await handleUpdate(ctx, cb(clinic, `rp:ans:${rfId}`));
  await handleUpdate(ctx, dm(clinic, "Payment was sent on 5 Dec, receipt available."));
  assertEquals((await sql`select reply_text is not null r from risk_flags where id = ${rfId}`)[0].r, true);
  // one report per reporter + job
  const dup = await (async () => { try { await sql`insert into risk_flags(subject_profile_id, reporter_id, category, evidence, listing_id) select subject_profile_id, reporter_id, 'other', 'dup', listing_id from risk_flags where id = ${rfId}`; return false; } catch { return true; } })();
  assert(dup, "one report per job");
  // restrict 7 days → clinic cannot post; lift → can
  await handleUpdate(ctx, cb(adm, `adm:rfr7:${rfId}`, 91));
  assertEquals((await sql`select restricted_until > now() r from profiles where tg_user_id = ${clinic.id}`)[0].r, true);
  await handleUpdate(ctx, cb(adm, `adm:rfl:${rfId}`, 91));
  assertEquals((await sql`select restricted_until is null r from profiles where tg_user_id = ${clinic.id}`)[0].r, true, "restriction lifted");
  // announce: preview → post now (option B) → silent notice in the feedback topic
  await handleUpdate(ctx, cb(adm, `adm:rfr7:${rfId}`, 91));
  calls.length = 0;
  await handleUpdate(ctx, cb(adm, `adm:rfa:${rfId}`, 91));
  const now = btns(calls.find((c) => c.method === "editMessageText")).find((b) => b.callback_data === `adm:rfn:${rfId}`);
  assert(now, "'Post now' offered at admin's decision");
  calls.length = 0;
  await handleUpdate(ctx, cb(adm, `adm:rfn:${rfId}`, 91));
  const noticeMsg = calls.find((c) => c.method === "sendMessage" && c.body.chat_id === GROUP);
  assert(noticeMsg?.body.text.includes("Community notice"), "notice posted to group");
  assert(!/\d{9,}/.test(noticeMsg!.body.text), "notice has no phone numbers");
  await handleUpdate(ctx, cb(adm, `adm:rfl:${rfId}`, 91));   // lift so later tests are unaffected

  // 11c. Feedback pin button (?start=rep) opens the same report flow
  calls.length = 0;
  await handleUpdate(ctx, dm(dr, "/start rep"));
  assert(lastTo(calls, dr.id)?.body.text.includes("Report a problem") || lastTo(calls, dr.id)?.body.text.includes("No recent jobs"), "start=rep opens reports");


  // 12. Web API: auth via initData → public search (no PII) → post via form → apply → alerts
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const r = await handleApi(ctx, new Request(`https://x.supabase.co/functions/v1/api${path}`, {
      method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    }));
    return { status: r.status, body: await r.json() };
  };
  const auth = await call("POST", "/auth", { initData: await buildInitData({ id: clinic.id, first_name: "Klinik Senyum" }, env.TG_BOT_TOKEN) });
  assertEquals(auth.status, 200);
  const tok = auth.body.token;
  assertEquals(auth.body.profile.role, "clinic");
  const bad = await call("POST", "/auth", { initData: "user=%7B%22id%22%3A1%7D&auth_date=1&hash=00" });
  assertEquals(bad.status, 401);
  const [kl] = await sql`select id from regions where slug = 'kuala-lumpur' and level = 1`;
  const ahead = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);   // real future date (web API checks the real clock)
  const posted = await call("POST", "/listings", { kind: "locum_vacancy", role_needed: "doctor", clinic_name: "Klinik Senyum Bangsar",
    state_id: kl.id, rate_rm: "45", rate_unit: "hour", slots: [{ date: ahead(2), part: "full_day" }] }, tok);
  assertEquals(posted.status, 200, JSON.stringify(posted.body));
  assertEquals(posted.body.status, "open");
  // public search (no PII). Runs on this fresh, future-dated listing: SQL drops past dates by the real date, the test clock is fixed.
  const pub = await call("GET", "/listings?role=doctor");
  assertEquals(pub.status, 200);
  assert(pub.body.some((l: { ref: string }) => l.ref === posted.body.ref), "fresh listing is in public search");
  assert(!JSON.stringify(pub.body).includes("raw_text") && !JSON.stringify(pub.body).includes("+60"), "no PII in public search");
  const noRate = await call("POST", "/listings", { kind: "locum_vacancy", role_needed: "doctor", clinic_name: "K", state_id: kl.id,
    slots: [{ date: ahead(3), part: "full_day" }] }, tok);
  assertEquals(noRate.status, 400);
  const drAuth = (await call("POST", "/auth", { initData: await buildInitData({ id: dr.id, first_name: "Aisyah" }, env.TG_BOT_TOKEN) })).body.token;
  const ap = await call("POST", `/listings/${posted.body.ref}/apply`, { message: "Available all day" }, drAuth);
  assertEquals(ap.status, 200, JSON.stringify(ap.body));
  const mine = await call("GET", "/me/listings", undefined, tok);
  const target = mine.body.find((l: any) => l.ref === posted.body.ref);
  assertEquals(target.applicants.length, 1);
  // 12a. D-49: one multi-date submission → one listing (one Telegram card) → one web row per date; apply for one date
  const dIn = (n: number) => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 10);
  await sql`update profiles set apc_expiry = ${dIn(400)} where tg_user_id = ${dr.id}`;
  calls.length = 0;
  const multi = await call("POST", "/listings", { kind: "locum_vacancy", role_needed: "doctor", clinic_name: "Klinik Senyum Multi",
    state_id: kl.id, rate_rm: "50", rate_unit: "hour", slots: [{ date: dIn(12), part: "full_day" }, { date: dIn(10), part: "full_day" }] }, tok);
  assertEquals(multi.status, 200, JSON.stringify(multi.body));
  assertEquals(calls.filter((c) => c.method === "sendMessage" && String(c.body.text).includes(multi.body.ref) && c.body.chat_id === GROUP).length, 1, "one Telegram card");
  const rowsM = (await call("GET", "/listings?role=doctor&sort=date&limit=50")).body.filter((r: any) => r.ref === multi.body.ref);
  assertEquals(rowsM.map((r: any) => String(r.slot_date).slice(0, 10)), [dIn(10), dIn(12)], JSON.stringify(rowsM.map((r: any) => r.slot_date)));
  assert(rowsM.every((r: any) => r.slots.length === 1 && r.slots[0].date === r.slot_date && r.slot_count === 2), JSON.stringify(rowsM[0]));
  const apD = await call("POST", `/listings/${multi.body.ref}/apply`, { date: dIn(12) }, drAuth);
  assertEquals(apD.status, 200, JSON.stringify(apD.body));
  assert(calls.some((c) => c.body.chat_id === clinic.id && String(c.body.text).includes("only")), "poster told which date");
  assertEquals((await call("POST", `/listings/${multi.body.ref}/apply`, { date: dIn(12) }, drAuth)).status, 400, "same date twice rejected");
  assertEquals((await call("POST", `/listings/${multi.body.ref}/apply`, { date: dIn(10) }, drAuth)).status, 200, "other date ok");
  const myAppsM = (await call("GET", "/me/applications", undefined, drAuth)).body.filter((x: any) => x.ref === multi.body.ref);
  assertEquals(myAppsM.map((x: any) => x.slot_date).sort(), [dIn(10), dIn(12)]);
  assertEquals(target.applicants[0].phone, null, "phone hidden until accepted");
  const acc = await call("PATCH", `/applications/${target.applicants[0].id}`, { status: "accepted" }, tok);
  assertEquals(acc.status, 200);
  const myApps = await call("GET", "/me/applications", undefined, drAuth);
  assert(myApps.body.some((a: any) => a.contact?.name), "applicant sees contact after acceptance");
  const al = await call("POST", "/alerts", { role_needed: "doctor", state_ids: [kl.id] }, drAuth);
  assertEquals(al.status, 200);
  const exp = await call("GET", "/me/export", undefined, drAuth);
  assertEquals(exp.body.profile.display_name, "Aisyah");
  const ev = await call("POST", "/events", { title: "Endo Masterclass", organiser_name: "MDA", starts_at: "2027-01-10T01:00:00Z", fee_rm: 0, state_id: kl.id }, drAuth);
  assertEquals(ev.body.status, "pending_review");
  // 12b. Web access details (D-28): validation, multi-role, MMC queued for admin check
  const badDet = await call("POST", "/me/details", { full_name: "Dr Aisyah Rahman", workplace: "Klinik Senyum", phone: "0123456789", email: "a@b.my",
    roles: [{ role: "doctor", years: 6 }] }, drAuth);
  assertEquals(badDet.status, 400); assert(badDet.body.error.includes("MMC"), badDet.body.error);
  const det = await call("POST", "/me/details", { full_name: "Dr Aisyah Rahman", workplace: "Klinik Senyum", phone: "012-345 6789", email: "aisyah@example.my",
    mdc_no: "12345", roles: [{ role: "doctor", years: 6 }, { role: "clinic", years: 2 }] }, drAuth);
  assertEquals(det.status, 400, "D-46: clinic role needs clinic details"); assert(det.body.error.includes("clinic name"), det.body.error);
  const det2 = await call("POST", "/me/details", { full_name: "Dr Aisyah Rahman", workplace: "Klinik Senyum", phone: "012-345 6789", email: "aisyah@example.my",
    mdc_no: "12345", clinic_name: "Klinik Aisyah", clinic_phone: "03-3333 4444", clinic_email: "hello@aisyah.my",
    roles: [{ role: "doctor", years: 6 }, { role: "clinic", years: 2 }] }, drAuth);
  assertEquals(det2.status, 200, JSON.stringify(det2.body));
  assert(det2.body.details_complete && det2.body.roles.length === 2 && det2.body.phone === "+60123456789");
  assertEquals([det2.body.org?.name, det2.body.org?.phone, det2.body.org?.email], ["Klinik Aisyah", "+60333334444", "hello@aisyah.my"]);
  const patchPhone = await call("PATCH", "/me", { phone: "x" }, drAuth);
  assertEquals((await call("GET", "/me", undefined, drAuth)).body.phone, "+60123456789", "phone only via /me/details");
  assertEquals(patchPhone.status, 200);
  const unauth = await call("GET", "/me");
  assertEquals(unauth.status, 401);

  // 13. Expiry via cron edits the card
  await sql`update listings set expires_at = now() - interval '1 minute' where ref = ${posted.body.ref}`;
  calls.length = 0;
  const t2 = await runTick(ctx);
  assert(t2.expired >= 1);
  assert(calls.some((c) => c.method === "editMessageText" && String(c.body.text).includes("⚫ EXPIRED")), "expired card edited");

  // 14. D-37 onboarding announcement: preview → admin DM only; confirm → General + pin, once
  calls.length = 0;
  const pv = await announceOnboard(ctx, false);
  assertEquals(pv.preview_sent_to, 1);
  assert(!calls.some((c) => c.body.chat_id === GROUP), "preview never touches the group");
  assert(btns(lastTo(calls, ADMIN)).some((b) => b.url?.includes("start=ob_announce")), "start deep link");
  const an = await announceOnboard(ctx, true);
  assert(an.announced, JSON.stringify(an));
  assert(calls.some((c) => c.method === "pinChatMessage" && c.body.chat_id === GROUP));
  assertEquals((await announceOnboard(ctx, true)).skipped, "already announced");
  // short reminder: replaces the long pin, loud pin (notifies all), once
  calls.length = 0;
  const sh = await announceOnboard(ctx, true, "short");
  assert(sh.announced, JSON.stringify(sh));
  assert(calls.some((c) => c.method === "unpinChatMessage" && c.body.message_id === an.announced), "old long pin removed");
  assert(calls.some((c) => c.method === "pinChatMessage" && c.body.message_id === sh.announced && c.body.disable_notification === false), "loud pin");
  assertEquals((await announceOnboard(ctx, true, "short")).skipped, "already announced");
  // source tracked when a member taps the link
  const nm = user(7007, "Newbie");
  await handleUpdate(ctx, dm(nm, "/start ob_announce"));
  const [src] = await sql`select data from audit_log where action = 'onboard_link' order by id desc limit 1`;
  assertEquals(src.data.src, "announce");

  await sql.end();
});

Deno.test({ name: "D-45: jobs posted only by clinic/supplier (1-tap role, held post published); phone required to apply", ignore: !DB, sanitizeResources: false, sanitizeOps: false }, async () => {
  const sql = postgres(DB!, { prepare: false, max: 2, types: { bigint: postgres.BigInt }, transform: { undefined: null }, onnotice: () => {} });
  const { tg, calls } = fakeTg();
  const ctx: Ctx = { sql: sql as any, tg, env, now: () => new Date("2026-12-06T04:00:00Z") };
  const job = (clinic: string) => `Locum doctor needed
📍 ${clinic}, Puchong, Selangor
📅 20/12/2026 9am-6pm
💰 RM45/hr
Contact Dr Tan`;

  // a) doctor (started bot) posts a job in the intake topic → held, DM asks who it's for → "doctor" → nothing posted
  const doc = user(4501, "Dr Nur");
  await sql`insert into profiles (tg_user_id, role, segment, display_name, tg_started_bot, onboarded_at) values (${doc.id}, 'doctor', 'gp', 'Dr Nur', true, now())`;
  calls.length = 0;
  await handleUpdate(ctx, groupMsg(doc, 10, job("Klinik Nur")));
  assert(calls.some((c) => c.method === "deleteMessage"), "raw post removed");
  assert(!calls.some((c) => c.body.message_thread_id === 11), "no card for a doctor poster");
  const q = lastTo(calls, doc.id)!;
  assert(q.body.text.includes("Only clinics, suppliers and event organisers") && btns(q).some((b) => b.callback_data === "pr:clinic"), "role question by DM");
  await handleUpdate(ctx, cb(doc, "pr:no"));
  const [{ n: none }] = await sql`select count(*)::int n from listings l join profiles p on p.id = l.poster_id where p.tg_user_id = ${doc.id}`;
  assertEquals(none, 0, "doctor did not post");
  assert(calls.some((c) => c.method === "editMessageText" && String(c.body.text).includes("can't post jobs")), "told what they can do");

  // b) unknown member (never started bot) posts → group button start=pr → /start pr → "clinic" → held post goes live
  const kl = user(4502, "Klinik Ceria");
  calls.length = 0;
  await handleUpdate(ctx, groupMsg(kl, 10, job("Klinik Ceria")));
  const note = calls.find((c) => c.method === "sendMessage" && c.body.message_thread_id === 10);
  assert(btns(note).some((b) => b.url?.endsWith("start=pr")), "group button to confirm role");
  await handleUpdate(ctx, dm(kl, "/start pr"));
  assert(btns(lastTo(calls, kl.id)).some((b) => b.callback_data === "pr:clinic"), "role buttons after /start pr");
  calls.length = 0;
  await handleUpdate(ctx, cb(kl, "pr:clinic"));
  // D-46: clinic details first (name → phone → email), placeholder "Klinik XXX"
  const askName = lastTo(calls, kl.id)!;
  assert(askName.body.text.includes("clinic name") && askName.body.reply_markup?.input_field_placeholder === "Klinik XXX", "clinic name asked with placeholder");
  assert(!calls.some((c) => c.body.message_thread_id === 11), "not posted before clinic details");
  await handleUpdate(ctx, dm(kl, "Klinik Ceria"));
  await handleUpdate(ctx, dm(kl, "12"));
  assert(lastTo(calls, kl.id)!.body.text.includes("Malaysian number"), "bad clinic phone rejected");
  await handleUpdate(ctx, dm(kl, "03-7777 1234"));
  await handleUpdate(ctx, dm(kl, "not-an-email"));
  assert(lastTo(calls, kl.id)!.body.text.includes("valid email"), "bad clinic email rejected");
  await handleUpdate(ctx, dm(kl, "Admin@Ceria.my"));
  const [org] = await sql`select o.name, o.phone, o.email from orgs o join org_members m on m.org_id = o.id join profiles p on p.id = m.profile_id where p.tg_user_id = ${kl.id}`;
  assertEquals([org.name, org.phone, org.email], ["Klinik Ceria", "+60377771234", "admin@ceria.my"]);
  const card = calls.find((c) => c.method === "sendMessage" && c.body.message_thread_id === 11);
  assert(card && card.body.text.includes("Klinik Ceria"), "held post published as a card");
  const [klp] = await sql`select role, fn_has_role(id, 'clinic') c from profiles where tg_user_id = ${kl.id}`;
  assert(klp.role === "clinic" && klp.c, "clinic role recorded");
  const ref = /V\d{4}/.exec(card!.body.text)![0];

  // c) ✍️ Post a Job menu: doctor gets the role question; supplier can post
  calls.length = 0;
  await handleUpdate(ctx, dm(doc, "✍️ Post a Job"));
  assert(lastTo(calls, doc.id)!.body.text.includes("Only clinics"), "doctor gated in DM");
  const sup = user(4503, "DentSupply");
  await sql`insert into profiles (tg_user_id, role, segment, display_name, tg_started_bot, onboarded_at) values (${sup.id}, 'supplier', 'supplier', 'DentSupply', true, now())`;
  await sql`insert into consent_log (profile_id, purpose, granted, notice_version, channel) select id, 'platform_use', true, 'v1', 'telegram' from profiles where tg_user_id in (${doc.id}, ${sup.id})`;
  await handleUpdate(ctx, dm(sup, "✍️ Post a Job"));
  assert(lastTo(calls, sup.id)!.body.text.includes("Send your job in one message"), "supplier can post jobs");

  // d) doctor without phone applies → asked for phone (required) → types it → application sent
  await sql`update profiles set apc_expiry = '2027-12-31' where tg_user_id = ${doc.id}`;
  calls.length = 0;
  await handleUpdate(ctx, cb(doc, `ap:${ref}`));
  assert(lastTo(calls, doc.id)!.body.text.includes("To apply, share your phone number"), "phone asked before applying");
  const [{ n: before }] = await sql`select count(*)::int n from applications a join profiles p on p.id = a.applicant_id where p.tg_user_id = ${doc.id}`;
  assertEquals(before, 0, "no application without phone");
  await handleUpdate(ctx, dm(doc, "12345"));
  assert(lastTo(calls, doc.id)!.body.text.includes("Malaysian number"), "bad number rejected");
  await handleUpdate(ctx, dm(doc, "012-777 8899"));
  const [ap] = await sql`select p.phone, (select count(*)::int from applications a where a.applicant_id = p.id) n from profiles p where tg_user_id = ${doc.id}`;
  assertEquals([ap.phone, ap.n], ["+60127778899", 1], "phone saved + applied");
  await sql.end();
});

Deno.test({ name: "D-48: doctor APC Yes/No (No blocks, next-year job asks that year); Clinic Assistant asked experience only, no checks", ignore: !DB, sanitizeResources: false, sanitizeOps: false }, async () => {
  const sql = postgres(DB!, { prepare: false, max: 2, types: { bigint: postgres.BigInt }, transform: { undefined: null }, onnotice: () => {} });
  const { tg, calls } = fakeTg();
  const ctx: Ctx = { sql: sql as any, tg, env, now: () => new Date("2026-12-06T04:00:00Z") };
  const [st] = await sql`select id from regions where slug = 'selangor' and level = 1`;
  const [poster] = await sql`insert into profiles (tg_user_id, role, segment, display_name, phone) values (4801, 'clinic', 'clinic_provider', 'Klinik D48', '+60123000001') returning id`;
  await sql`select fn_save_clinic(${poster.id}, 'Klinik D48', '03-1111 2222', 'd48@klinik.my')`;
  const mk = async (role: string, date: string) => {
    const [l] = await sql`insert into listings (kind, role_needed, poster_id, clinic_name, state_id, rate_amount_sen, rate_unit, status, source)
      values ('locum_vacancy', ${role}, ${poster.id}, 'Klinik D48', ${st.id}, 5000, 'hour', 'draft', 'web') returning id, ref`;
    await sql`insert into listing_slots (listing_id, slot_date, part) values (${l.id}, ${date}, 'full_day')`;
    await sql`update listings set status = 'open', posted_at = now(), expires_at = now() + interval '30 days' where id = ${l.id}`;
    return l.ref as string;
  };
  const vNow = await mk("doctor", "2026-12-20"), vNext = await mk("doctor", "2027-01-15"), vDsa = await mk("ca", "2026-12-21");
  const ob = async (id: number, role: string, seg: string) => {
    await sql`insert into profiles (tg_user_id, role, segment, display_name, phone, onboarded_at, tg_started_bot) values (${id}, ${role}, ${seg}, 'M', '+6012300' || ${id}, now(), true)`;
    await sql`insert into consent_log (profile_id, purpose, granted, notice_version, channel) select id, 'platform_use', true, 'v1', 'telegram' from profiles where tg_user_id = ${id}`;
  };
  const apps = async (id: number) => (await sql`select count(*)::int n from applications a join profiles p on p.id = a.applicant_id where p.tg_user_id = ${id}`)[0].n;

  // doctor answers No → not applied, told why
  const d1 = user(4802, "Dr No"); await ob(d1.id, "doctor", "gp");
  await handleUpdate(ctx, cb(d1, `ap:${vNow}`));
  assert(lastTo(calls, d1.id)!.body.text.includes("APC still active this year (2026)"), "this-year wording");
  await handleUpdate(ctx, cb(d1, `apc:n:2026:${vNow}`));
  assert(lastTo(calls, d1.id)!.body.text.includes("need an active APC"), "No explained");
  assertEquals(await apps(d1.id), 0);

  // doctor Yes → applied; next-year job asks "for 2027"
  const d2 = user(4803, "Dr Yes"); await ob(d2.id, "doctor", "gp");
  await handleUpdate(ctx, cb(d2, `ap:${vNow}`));
  await handleUpdate(ctx, dm(d2, "ya"));
  assertEquals(await apps(d2.id), 1, "typed 'ya' accepted");
  await handleUpdate(ctx, cb(d2, `ap:${vNext}`));
  const q27 = lastTo(calls, d2.id)!;
  assert(q27.body.text.includes("for 2027") && btns(q27).some((b) => b.callback_data === `apc:y:2027:${vNext}`), q27.body.text);
  await handleUpdate(ctx, cb(d2, `apc:y:2027:${vNext}`));
  assertEquals(await apps(d2.id), 2);

  // Clinic Assistant: one question (experience), no APC / verification
  const a1 = user(4804, "Siti"); await ob(a1.id, "ca", "locum_ca");
  calls.length = 0;
  await handleUpdate(ctx, cb(a1, `ap:${vDsa}`));
  const xq = lastTo(calls, a1.id)!;
  assert(xq.body.text.includes("experience as a Clinic Assistant") && btns(xq).some((b) => b.callback_data === `dx:0:${vDsa}`), "Clinic Assistant experience asked");
  assert(!calls.some((c) => String(c.body.text).includes("APC")), "no APC for Clinic Assistant");
  await handleUpdate(ctx, cb(a1, `dx:3:${vDsa}`));
  assertEquals(await apps(a1.id), 1, "Clinic Assistant applied after experience");
  const [px] = await sql`select years_experience y from profiles where tg_user_id = ${a1.id}`;
  assertEquals(px.y, 3);
  const a2 = user(4805, "New Clinic Assistant"); await ob(a2.id, "ca", "locum_ca");
  await handleUpdate(ctx, cb(a2, `ap:${vDsa}`));
  await handleUpdate(ctx, dm(a2, "no"));
  assertEquals(await apps(a2.id), 1, "new Clinic Assistant (no experience) can apply");
  await sql.end();
});

Deno.test({ name: "D-52: locum fill check + survey, group nudge, weekly digest/stats preview, no 'stuck' admin DMs", ignore: !DB, sanitizeResources: false, sanitizeOps: false }, async () => {
  const sql = postgres(DB!, { prepare: false, max: 2, types: { bigint: postgres.BigInt }, transform: { undefined: null }, onnotice: () => {} });
  const { tg, calls } = fakeTg();
  const ctx: Ctx = { sql: sql as any, tg, env, now: () => new Date("2026-12-09T04:00:00Z") };   // 12:00 MYT
  const [st] = await sql`select id from regions where slug = 'selangor' and level = 1`;
  const [poster] = await sql`insert into profiles (tg_user_id, role, segment, display_name, phone, tg_started_bot) values (5201, 'clinic', 'clinic_provider', 'Klinik D52', '+60123000052', true) returning id`;
  await sql`select fn_save_clinic(${poster.id}, 'Klinik D52', '03-5252 5252', 'd52@klinik.my')`;
  const mk = async (offsetDays: number, status: string) => {
    const [l] = await sql`insert into listings (kind, role_needed, poster_id, clinic_name, state_id, rate_amount_sen, rate_unit, status, source)
      values ('locum_vacancy', 'doctor', ${poster.id}, 'Klinik D52', ${st.id}, 5000, 'hour', 'draft', 'web') returning id, ref`;
    await sql`insert into listing_slots (listing_id, slot_date, part) values (${l.id}, (now() at time zone 'Asia/Kuala_Lumpur')::date + ${offsetDays}::int, 'full_day')`;
    await sql`update listings set status = ${status}, posted_at = now() - interval '3 days', expires_at = now() + interval '30 days' where id = ${l.id}`;
    return l.ref as string;
  };
  const soon = await mk(1, "open"), passed = await mk(-3, "expired"), far = await mk(10, "open");
  const pu = user(5201, "Clinic");

  const r1 = await runTick(ctx);
  assert((r1 as any).fill.checks >= 1 && (r1 as any).fill.surveys >= 1, JSON.stringify((r1 as any).fill));
  const toPoster = calls.filter((c) => c.method === "sendMessage" && c.body.chat_id === 5201).map((c) => c);
  assert(toPoster.some((c) => btns(c).some((b) => b.callback_data === `fc:o:${soon}`)), "open locum with date in 2 days gets 'found a locum?'");
  assert(toPoster.some((c) => btns(c).some((b) => b.callback_data === `fs:j:${passed}`)), "passed locum gets survey");
  assert(!toPoster.some((c) => String(c.body.text).includes(far)), "far-off locum not asked yet");
  calls.length = 0;
  await runTick(ctx);
  assert(!calls.some((c) => c.body.chat_id === 5201 && /Quick check|have passed/.test(String(c.body.text))), "asked once only");

  await handleUpdate(ctx, cb(pu, `fc:o:${soon}`));
  const [s1] = await sql`select status, fill_source from listings where ref = ${soon}`;
  assertEquals([s1.status, s1.fill_source], ["filled", "outside"]);
  await handleUpdate(ctx, dm(pu, "More Clinic Assistants in Klang please"));
  const [n1] = await sql`select fill_note from listings where ref = ${soon}`;
  assertEquals(n1.fill_note, "More Clinic Assistants in Klang please");
  await handleUpdate(ctx, cb(pu, `fs:j:${passed}`));
  const [s2] = await sql`select fill_source from listings where ref = ${passed}`;
  assertEquals(s2.fill_source, "outside", "F0007: 'via LocumJom' with no applicant on record is not credited to LocumJom");
  await handleUpdate(ctx, cb(user(5299, "Stranger"), `fc:j:${far}`));
  const [s3] = await sql`select status, fill_source from listings where ref = ${far}`;
  assertEquals([s3.status, s3.fill_source], ["open", null], "only the poster can answer");

  // nudge: never-started member writes in a bot-only topic → one temp reply with ob_nudge, max once / 24 h
  calls.length = 0;
  const stranger = user(5202, "Newbie");
  await handleUpdate(ctx, groupMsg(stranger, 77777, "hello can I post here?"));
  const nudge = calls.find((c) => c.method === "sendMessage" && c.body.chat_id === GROUP);
  assert(nudge && btns(nudge).some((b) => b.url?.includes("start=ob_nudge")) && nudge.body.message_thread_id === 77777, JSON.stringify(calls.map((c) => c.method)));
  const [cl] = await sql`select 1 from tg_cleanup where message_id = ${nudge!.body ? 0 : 0} or chat_id = ${GROUP} limit 1`;
  assert(cl, "nudge scheduled for deletion");
  calls.length = 0;
  await handleUpdate(ctx, groupMsg(stranger, 77777, "hello again"));
  assert(!calls.some((c) => c.method === "sendMessage" && c.body.chat_id === GROUP), "no second nudge within 24 h");

  // admin watch: stuck member no longer DMs admins
  await sql`insert into bot_state (tg_user_id, step, data, updated_at) values (5201, 'details', '{}', now() - interval '1 hour')
            on conflict (tg_user_id) do update set step = 'details', updated_at = now() - interval '1 hour'`;
  calls.length = 0;
  await adminWatch(ctx);
  assert(!calls.some((c) => c.body.chat_id === ADMIN && /stuck|not finished/i.test(String(c.body.text))), "no stuck/draft admin DMs");

  // weekly preview: digest + stats to admins only
  calls.length = 0;
  const w = await runWeekly(ctx, true);
  assertEquals((w as any).digest, "preview");
  assert(!calls.some((c) => c.method === "sendMessage" && c.body.chat_id === GROUP), "preview never posts in group");
  const adminTexts = calls.filter((c) => c.body.chat_id === ADMIN).map((c) => String(c.body.text));
  assert(adminTexts.some((t) => t.includes("LocumJom this week") && t.includes("locum date")), adminTexts.join("\n---\n"));
  assert(adminTexts.some((t) => t.includes("Weekly stats") && t.includes("More Clinic Assistants in Klang please")), "stats include survey notes");
  await sql.end();
});

Deno.test({ name: "GP-1: medical assistant role — MA job asks experience (no APC); clinic assistant can't apply to MA job", ignore: !DB, sanitizeResources: false, sanitizeOps: false }, async () => {
  const sql = postgres(DB!, { prepare: false, max: 2, types: { bigint: postgres.BigInt }, transform: { undefined: null }, onnotice: () => {} });
  const { tg, calls } = fakeTg();
  const ctx: Ctx = { sql: sql as any, tg, env, now: () => new Date("2026-12-06T04:00:00Z") };
  const [st] = await sql`select id from regions where slug = 'selangor' and level = 1`;
  const [poster] = await sql`insert into profiles (tg_user_id, role, segment, display_name, phone) values (7701, 'clinic', 'clinic_provider', 'Klinik GP1', '+60123007701') returning id`;
  await sql`select fn_save_clinic(${poster.id}, 'Klinik Mediviron GP1', '03-7701 7701', 'gp1@klinik.my')`;
  const [l] = await sql`insert into listings (kind, role_needed, poster_id, clinic_name, state_id, rate_amount_sen, rate_unit, status, source)
    values ('locum_vacancy', 'ma', ${poster.id}, 'Klinik Mediviron GP1', ${st.id}, 3000, 'hour', 'draft', 'web') returning id, ref`;
  await sql`insert into listing_slots (listing_id, slot_date, part) values (${l.id}, '2026-12-20', 'full_day')`;
  await sql`update listings set status = 'open', posted_at = now(), expires_at = now() + interval '30 days' where id = ${l.id}`;
  const ob = async (id: number, role: string, seg: string) => {
    await sql`insert into profiles (tg_user_id, role, segment, display_name, phone, onboarded_at, tg_started_bot) values (${id}, ${role}, ${seg}, 'M', '+6012300' || ${id}, now(), true)`;
    await sql`insert into profile_roles (profile_id, role, years_experience) select id, ${role}::user_role, 0 from profiles where tg_user_id = ${id} on conflict do nothing`;
    await sql`insert into consent_log (profile_id, purpose, granted, notice_version, channel) select id, 'platform_use', true, 'v1', 'telegram' from profiles where tg_user_id = ${id}`;
  };
  const ma = user(7702, "Encik MA"); await ob(ma.id, "ma", "locum_ma");
  await handleUpdate(ctx, cb(ma, `ap:${l.ref}`));
  const q = lastTo(calls, ma.id)!;
  assert(q.body.text.includes("experience as a Medical Assistant") && !q.body.text.includes("APC"), q.body.text);
  await handleUpdate(ctx, cb(ma, `dx:3:${l.ref}`));
  const [{ n }] = await sql`select count(*)::int n from applications where listing_id = ${l.id}`;
  assertEquals(n, 1, "MA applied");
  const ca = user(7703, "Cik CA"); await ob(ca.id, "ca", "locum_ca");
  await sql`update profiles set years_experience = 1 where tg_user_id = ${ca.id}`;
  await handleUpdate(ctx, cb(ca, `ap:${l.ref}`));
  assert(calls.some((c) => c.body.chat_id === ca.id && String(c.body.text).includes("medical assistants only")), "CA blocked from MA job");
  await sql.end();
});

Deno.test({ name: "F0007: poster completes/no-shows from the bot; 'filled via LocumJom' needs a real applicant", ignore: !DB, sanitizeResources: false, sanitizeOps: false }, async () => {
  const sql = postgres(DB!, { prepare: false, max: 2, types: { bigint: postgres.BigInt }, transform: { undefined: null }, onnotice: () => {} });
  const { tg, calls } = fakeTg();
  const ctx: Ctx = { sql: sql as any, tg, env, now: () => new Date("2026-12-09T04:00:00Z") };
  const [st] = await sql`select id from regions where slug = 'selangor' and level = 1`;
  const [po] = await sql`insert into profiles (tg_user_id, role, segment, display_name, phone, tg_started_bot) values (5701, 'clinic', 'clinic_provider', 'Klinik F7', '+60123000057', true) returning id`;
  await sql`select fn_save_clinic(${po.id}, 'Klinik Keluarga F7', '03-5757 5757', 'f7@klinik.my')`;
  const [ap] = await sql`insert into profiles (tg_user_id, role, segment, display_name, phone, tg_started_bot) values (5702, 'ca', 'locum_ca', 'CA F7', '+60123000058', true) returning id`;
  await sql`update profiles set onboarded_at = now() where id = ${ap.id}`;
  const mk = async () => {
    const [l] = await sql`insert into listings (kind, role_needed, poster_id, clinic_name, state_id, rate_amount_sen, rate_unit, status, source)
      values ('locum_vacancy', 'ca', ${po.id}, 'Klinik Keluarga F7', ${st.id}, 1500, 'hour', 'draft', 'web') returning id, ref`;
    await sql`insert into listing_slots (listing_id, slot_date, part) values (${l.id}, '2026-12-10', 'full_day')`;
    await sql`update listings set status = 'open', posted_at = now() - interval '3 days', expires_at = now() + interval '30 days' where id = ${l.id}`;
    return l as { id: string; ref: string };
  };
  const pu = user(5701, "Clinic");

  // 1) "yes via LocumJom" with nobody who applied → recorded as outside, honest message, listing filled
  const a = await mk();
  calls.length = 0;
  await handleUpdate(ctx, cb(pu, `fc:j:${a.ref}`));
  const [la] = await sql`select status, fill_source from listings where id = ${a.id}`;
  assertEquals([la.status, la.fill_source], ["filled", "outside"], "no applicant → not credited to LocumJom");
  assert(calls.some((c) => c.method === "editMessageText" && /Nobody applied/.test(String(c.body.text))), "poster told why");

  // 2) applicant waiting → poster is asked who, taps name (acc) → accepted → can complete from the bot
  const b = await mk();
  const [app] = await sql`insert into applications (listing_id, applicant_id) values (${b.id}, ${ap.id}) returning id`;
  calls.length = 0;
  await handleUpdate(ctx, cb(pu, `fc:j:${b.ref}`));
  const ask = calls.find((c) => c.method === "editMessageText");
  assert(ask && btns(ask).some((x) => x.callback_data === `acc:${app.id}`), "asks which applicant");
  const [lb] = await sql`select fill_source from listings where id = ${b.id}`;
  assertEquals(lb.fill_source, null, "not credited until a person is picked");
  await handleUpdate(ctx, cb(pu, `acc:${app.id}`));
  calls.length = 0;
  await handleUpdate(ctx, dm(pu, "/my"));
  await handleUpdate(ctx, cb(pu, `my:${b.ref}`));
  assert(calls.some((c) => btns(c).some((x) => x.callback_data === `jd:c:${app.id}`)), "manage view offers 'Job completed'");
  await handleUpdate(ctx, cb(pu, `jd:c:${app.id}`));
  const [r1] = await sql`select status from applications where id = ${app.id}`;
  assertEquals(r1.status, "completed");

  // 3) no-show works; a stranger cannot mark someone else's application
  await handleUpdate(ctx, cb(pu, `jd:n:${app.id}`));
  assertEquals((await sql`select status from applications where id = ${app.id}`)[0].status, "no_show");
  await handleUpdate(ctx, cb(user(5799, "Stranger"), `jd:c:${app.id}`));
  assertEquals((await sql`select status from applications where id = ${app.id}`)[0].status, "no_show", "only the poster can record the outcome");
  await sql.end();
});

Deno.test({ name: "Phone nudge: doctor/MA/CA without a number is asked once a week when browsing jobs; students and clinics never", ignore: !DB, sanitizeResources: false, sanitizeOps: false }, async () => {
  const sql = postgres(DB!, { prepare: false, max: 2, types: { bigint: postgres.BigInt }, transform: { undefined: null }, onnotice: () => {} });
  const { tg, calls } = fakeTg();
  const ctx: Ctx = { sql: sql as any, tg, env, now: () => new Date() };
  await sql`insert into profiles (tg_user_id, role, segment, display_name, tg_started_bot, onboarded_at) values
    (5801, 'ca', 'locum_ca', 'No Phone', true, now()), (5802, 'doctor', 'gp', 'Has Phone', true, now()),
    (5803, 'clinic', 'clinic_provider', 'Clinic', true, now()), (5804, 'doctor', 'medical_student', 'Student', true, now())`;
  await sql`update profiles set phone = '+60123000802' where tg_user_id = 5802`;
  const asks = (id: number) => calls.filter((c) => c.method === "sendMessage" && c.body.chat_id === id && /add your phone number now/.test(String(c.body.text)));
  for (const id of [5801, 5802, 5803, 5804]) await handleUpdate(ctx, dm(user(id, "U"), "/jobs"));
  assertEquals([asks(5801).length, asks(5802).length, asks(5803).length, asks(5804).length], [1, 0, 0, 0]);
  assert(JSON.stringify(asks(5801)[0].body.reply_markup).includes("request_contact"), "contact-share button");
  await handleUpdate(ctx, dm(user(5801, "U"), "/jobs"));
  assertEquals(asks(5801).length, 1, "not again within 7 days");
  await sql`update profiles set phone_nudge_at = now() - interval '8 days' where tg_user_id = 5801`;
  await handleUpdate(ctx, dm(user(5801, "U"), "/jobs"));
  assertEquals(asks(5801).length, 2, "again after 7 days");
  await sql.end();
});
