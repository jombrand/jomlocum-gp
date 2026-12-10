import { assert, assertEquals } from "jsr:@std/assert@1";
import { extract, extractDates, extractRate, extractTime, missingFields, toSen } from "../_shared/extract.ts";
import { prefilter, moderateListing, type Classifier } from "../_shared/moderate.ts";
import { renderCard, cardKeyboard, topicKey, renderEvent, fmtRate } from "../_shared/card.ts";
import { buildInitData, verifyInitData, signSession, verifySession, verifyLoginWidget } from "../_shared/auth.ts";
import { screenJoin, captcha } from "../_shared/screen.ts";
import { parseApc } from "../bot/handler.ts";
import { findPlace } from "../_shared/geo.ts";
import { applicantSummary } from "../_shared/service.ts";

const REF = new Date("2026-12-06T04:00:00Z");

Deno.test("toSen: integer sen, no float drift", () => {
  assertEquals(toSen("40"), 4000);
  assertEquals(toSen("40.5"), 4050);
  assertEquals(toSen("0.10"), 10);
  assertEquals(toSen("1,200"), 120000);
  assertEquals(toSen("5k"), 500000);
  assertEquals(toSen("abc"), undefined);
});

Deno.test("rate parsing", () => {
  assertEquals(extractRate("RM40/hr or 40% whichever higher"),
    { rate_amount_sen: 4000, rate_unit: "hour", rate_percent: "40", rate_note: "whichever is higher" });
  assertEquals(extractRate("Rate: RM 350 per day").rate_amount_sen, 35000);
  assertEquals(extractRate("Rate: RM 350 per day").rate_unit, "day");
  assertEquals(extractRate("rm12/hour").rate_unit, "hour");
  assertEquals(extractRate("Basic RM5,000 + comm").rate_unit, "month");
  assertEquals(extractRate("35% commission").rate_unit, "percent");
  assertEquals(extractRate("rate negotiable").negotiable_only, true);
  assertEquals(extractRate("RM1/hr").rate_amount_sen, 100); // D-2: amount never policed
});

Deno.test("dates: ranges, lists, numeric, relative, year roll", () => {
  assertEquals(extractDates("12-14 Dec", REF), ["2026-12-12", "2026-12-13", "2026-12-14"]);
  assertEquals(extractDates("12, 13 & 20 December", REF), ["2026-12-12", "2026-12-13", "2026-12-20"]);
  assertEquals(extractDates("on 3 Jan", REF), ["2027-01-03"]);
  assertEquals(extractDates("date: 15/12", REF), ["2026-12-15"]);
  assertEquals(extractDates("Dec 24th", REF), ["2026-12-24"]);
  assertEquals(extractDates("locum tomorrow", REF), ["2026-12-07"]);
  assertEquals(extractDates("this Saturday", REF), ["2026-12-12"]); // ref is Sunday 6 Dec
  assertEquals(extractDates("RM40/hr 9am-6pm", REF), []);
});

Deno.test("times", () => {
  assertEquals(extractTime("9am-6pm"), { part: "custom", start: "09:00", end: "18:00" });
  assertEquals(extractTime("time: 9.30am - 5.30pm"), { part: "custom", start: "09:30", end: "17:30" });
  assertEquals(extractTime("0900-1800"), { part: "custom", start: "09:00", end: "18:00" });
  assertEquals(extractTime("2pm to 10pm"), { part: "custom", start: "14:00", end: "22:00" });
  assertEquals(extractTime("full day"), { part: "full_day" });
});

Deno.test("places: town → district + state; longest alias wins", () => {
  assertEquals(findPlace("Locum at Subang Jaya"), { state: "Selangor", district: "Petaling", area: "Subang Jaya" });
  assertEquals(findPlace("clinic in Bangsar"), { state: "Kuala Lumpur", district: "Kuala Lumpur", area: "Bangsar" });
  assertEquals(findPlace("Kuala Selangor area"), { state: "Selangor", district: "Kuala Selangor", area: "Kuala Selangor" });
  assertEquals(findPlace("locum KL"), { state: "Kuala Lumpur", district: "Kuala Lumpur" });
  assertEquals(findPlace("Ipoh"), { state: "Perak", district: "Kinta", area: "Ipoh" });
  assertEquals(findPlace("must speak BM"), {});
});

const POST = `URGENT LOCUM DOCTOR NEEDED
📍 Klinik Senyum, Puchong
📅 12 & 13 Dec, 9am-6pm
💰 RM40/hr or 40% whichever higher
Contact: Dr Lim 012-345 6789`;

Deno.test("extract: full real-style post", () => {
  const x = extract(POST, REF);
  assertEquals(x.kind, "locum_vacancy");
  assertEquals(x.role_needed, "doctor");
  assertEquals(x.state, "Selangor");
  assertEquals(x.district, "Petaling");
  assertEquals(x.rate_amount_sen, 4000);
  assertEquals(x.slots.length, 2);
  assertEquals(x.slots[0], { date: "2026-12-12", part: "custom", start: "09:00", end: "18:00" });
  assert(x.clinic_name?.startsWith("Klinik Senyum"), x.clinic_name);
  assertEquals(x.contact_name, "Dr Lim");
  assertEquals(missingFields(x), []);
});

Deno.test("extract: Clinic Assistant + missing rate → asks for rate", () => {
  const x = extract("Need Clinic Assistant locum at Smile Medical Studio Cheras this Saturday full day. Rate negotiable", REF);
  assertEquals(x.role_needed, "ca");
  assertEquals(x.state, "Kuala Lumpur");
  assertEquals(x.negotiable_only, true);
  assertEquals(missingFields(x), ["rate"]);
});

Deno.test("extract: availability + permanent", () => {
  assertEquals(extract("Hi I'm available for locum doctor 20 Dec around PJ, RM45/hr", REF).kind, "available");
  assertEquals(extract("We are hiring full time Clinic Assistant in Johor Bahru, basic RM2,000", REF).kind, "permanent");
});

Deno.test("prefilter: strips phone/wa/email; MyKad hard R4; spam R2", () => {
  const p = prefilter("Call 012-3456789 or wa.me/60123456789, email a@b.com");
  assert(p.hits.includes("phone") && p.hits.includes("wa_link") && p.hits.includes("email"));
  assert(!/\d{7}/.test(p.redacted), p.redacted);
  assertEquals(prefilter("patient IC 900101-14-5678").hardReject, "R4");
  assertEquals(prefilter("IC 900101145678 pls").hardReject, "R4");
  // 12-digit MY phones / wa.me links are NOT MyKad (backfill false positives)
  assertEquals(prefilter("WhatsApp https://wa.me/601112345678 or +60123456789 or 601234567890").hardReject, undefined);
  assertEquals(prefilter("Earn RM5000 passive income with crypto!").hardReject, "R2");
  assert(prefilter("Chinese speaking preferred").hits.includes("discrim") === false);
  assert(prefilter("Female only, Malay preferred").hits.includes("discrim"));   // race part
  assert(!prefilter("Female only").hits.includes("discrim"));
});

Deno.test("moderate: rules path approves complete post; rejects non-medical", async () => {
  const r = await moderateListing(POST, { now: REF });
  assertEquals(r.decision, "approve");
  assertEquals(r.missing, []);
  assert(!r.pre.redacted.includes("345 6789"));
  const g = await moderateListing("Locum dentist needed at Klinik Pergigian Senyum, RM60/hr", { now: REF });
  assertEquals(g.decision, "reject"); assertEquals(g.code, "R1");
  const d = await moderateListing("Locum doctor KL 12 Dec RM40/hr, female only", { now: REF });
  assert(d.code !== "R5");   // D-30: gender preference allowed
  assertEquals((await moderateListing("Locum doctor KL 12 Dec RM40/hr, Malay only", { now: REF })).code, "R5");
});

Deno.test("moderate: classifier merge; R8 and rate flags ignored; low conf → review", async () => {
  const cls: Classifier = () => Promise.resolve({
    decision: "approve", rejection_code: null, confidence: 0.95, flags: ["rate_too_low"],
    fields: { clinic_name: "Senyum Medical", state: "Selangor" },
  });
  const r = await moderateListing(POST, { now: REF, classifier: cls, model: "m" });
  assertEquals(r.decision, "approve"); // rate flag dropped (D-2)
  assertEquals(r.extracted.clinic_name, "Senyum Medical");
  const low: Classifier = () => Promise.resolve({ decision: "approve", rejection_code: null, confidence: 0.6, flags: [], fields: {} });
  assertEquals((await moderateListing(POST, { now: REF, classifier: low })).decision, "review");
  const r8: Classifier = () => Promise.resolve({ decision: "reject", rejection_code: "R8", confidence: 0.99, flags: [], fields: {} });
  assertEquals((await moderateListing(POST, { now: REF, classifier: r8 })).decision, "review");
  const boom: Classifier = () => Promise.reject(new Error("down"));
  assertEquals((await moderateListing(POST, { now: REF, classifier: boom })).decision, "review");
});

const CARD = {
  ref: "V0123", kind: "locum_vacancy" as const, role_needed: "doctor" as const, status: "open" as const,
  clinic_name: "Klinik Senyum", clinic_verified: true, contact_name: "Dr Lim",
  state: "Selangor", district: "Petaling", area: "Puchong",
  rate_amount_sen: 4000, rate_unit: "hour", rate_percent: "40.00", rate_note: "whichever is higher",
  slots: [{ date: "2026-12-12", part: "custom", start: "09:00", end: "18:00" }, { date: "2026-12-13", part: "full_day" }],
};

Deno.test("card snapshot (posting-rules §D1)", () => {
  assertEquals(renderCard(CARD), [
    "<b>🩺 DOCTOR LOCUM</b> · <code>V0123</code>",
    "<b>🟢 OPEN</b>",
    "",
    "🏥 Klinik Senyum",
    "📍 Puchong, Petaling, Selangor",
    "📅 Sat 12 Dec 2026 · 9:00 AM–6:00 PM",
    "      Sun 13 Dec 2026 · Full day",
    "💰 RM40/hr or 40% (whichever is higher)",
    "👤 Contact: Dr Lim",
    "",
    "#locum #doctor #selangor #petaling #dec2026 #v0123",
  ].join("\n"));
  assert(renderCard({ ...CARD, status: "filled" }).includes("🔴 FILLED"));
  assert(renderCard({ ...CARD, clinic_name: "A <b>&" }).includes("A &lt;b&gt;&amp;"));
});

Deno.test("card routing + keyboard", () => {
  assertEquals(topicKey(CARD), "doctor");
  assertEquals(topicKey({ kind: "locum_vacancy", role_needed: "ca" }), "ca");
  assertEquals(topicKey({ kind: "permanent", role_needed: "ca" }), "hiring");
  assertEquals(topicKey({ kind: "available", role_needed: "doctor" }), "locums");
  const k = cardKeyboard(CARD, "GPLocumJomBot", "https://app.x");
  assertEquals(k.inline_keyboard[0][0].url, "https://t.me/GPLocumJomBot?start=apply_V0123");
  assertEquals(k.inline_keyboard[0][1].url, "https://app.x/#/jobs?role=doctor&kind=locum_vacancy", "More jobs pre-filtered");
  assertEquals(cardKeyboard({ ...CARD, status: "filled" }, "b", "https://app.x").inline_keyboard[0].length, 1);
  assertEquals(fmtRate({ rate_amount_sen: 120050, rate_unit: "month" }), "RM1,200.50/month");
});

Deno.test("event card", () => {
  const t = renderEvent({ ref: "E0001", title: "Endo Masterclass", organiser_name: "MDA", starts_at: "2027-01-10T01:00:00Z",
    is_online: false, venue: "KLCC", state: "Kuala Lumpur", fee_sen: 0, cpd_points: "5.00" });
  assert(t.includes("Sun 10 Jan 2027 · 9:00 AM") && t.includes("Free") && t.includes("5 CPD points"), t);
});

Deno.test("auth: initData valid / tampered / stale; session; login widget", async () => {
  const tok = "123:ABC";
  const good = await buildInitData({ id: 42, first_name: "A" }, tok);
  assertEquals((await verifyInitData(good, tok))?.id, 42);
  assertEquals(await verifyInitData(good.replace("42", "43"), tok), null);
  assertEquals(await verifyInitData(good, "999:other"), null);
  const stale = await buildInitData({ id: 42 }, tok, Math.floor(Date.now() / 1000) - 25 * 3600);
  assertEquals(await verifyInitData(stale, tok), null);
  const s = await signSession(42, "sec");
  assertEquals(await verifySession(s, "sec"), 42);
  assertEquals(await verifySession(s, "bad"), null);
  assertEquals(await verifySession(await signSession(42, "sec", -1), "sec"), null);
  // widget: compute expected hash the same way Telegram documents it
  const data: Record<string, string | number> = { id: 7, first_name: "B", auth_date: Math.floor(Date.now() / 1000) };
  const dcs = Object.keys(data).sort().map((k) => `${k}=${data[k]}`).join("\n");
  const key = await crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", new TextEncoder().encode(tok)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const h = [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(dcs)))].map((b) => b.toString(16).padStart(2, "0")).join("");
  assertEquals((await verifyLoginWidget({ ...data, hash: h }, tok))?.id, 7);
  assertEquals(await verifyLoginWidget({ ...data, id: 8, hash: h }, tok), null);
});

Deno.test("join screening + captcha", () => {
  assertEquals(screenJoin({ user: { id: 1, is_bot: true } }).verdict, "decline");
  assertEquals(screenJoin({ user: { id: 1, first_name: "Crypto Signals VIP" } }).verdict, "decline");
  assertEquals(screenJoin({ user: { id: 1, first_name: "Aisyah" }, bio: "join t.me/freemoney" }).verdict, "decline");
  assertEquals(screenJoin({ user: { id: 1, first_name: "Dr Tan", username: "drtan" } }).verdict, "challenge");
  for (let i = 0; i < 50; i++) {
    const c = captcha(i * 7919);
    assertEquals(c.options.length, 4);
    assertEquals(c.options[c.answerIndex], "🩺");
    assertEquals(new Set(c.options).size, 4);
  }
});

Deno.test("hiring topic: kindHint defaults to permanent, explicit locum wins", async () => {
  const now = new Date("2026-12-07T02:00:00Z");
  const a = await moderateListing("Klinik Ceria Shah Alam needs doctor, basic RM6000/month, contact Dr Tan", { now, kindHint: "permanent" });
  assertEquals(a.extracted.kind, "permanent");
  assertEquals(topicKey({ kind: a.extracted.kind!, role_needed: "doctor" }), "hiring");
  const b = await moderateListing("Need locum doctor Sat 12/12 9-6 Puchong RM40/hr Klinik Senyum Dr Lim", { now, kindHint: "permanent" });
  assertEquals(b.extracted.kind, "locum_vacancy");
});

Deno.test("pinned templates parse when filled (D-29)", async () => {
  const now = new Date("2026-12-07T04:00:00Z");
  const loc = await moderateListing("LOCUM NEEDED\nRole: Doctor\nClinic: Klinik Senyum\nArea: Puchong, Selangor\nDate: 19/12/2026, 20/12/2026\nTime: 9am-6pm\nRate: RM40/hr or 40% (whichever is higher)\nContact person: Dr Lim\nRequirements: own loupes", { now });
  assertEquals([loc.decision, loc.extracted.kind, loc.extracted.role_needed, loc.extracted.contact_name, loc.extracted.rate_amount_sen, loc.extracted.slots.length], ["approve", "locum_vacancy", "doctor", "Dr Lim", 4000, 2]);
  const hir = await moderateListing("HIRING\nRole: Clinic Assistant\nType: Full-time\nClinic: Klinik Ceria\nArea: Shah Alam, Selangor\nSalary: RM1,800/month\nContact person: Cik Ani", { now });
  assertEquals([hir.extracted.kind, hir.extracted.role_needed, hir.extracted.rate_amount_sen, hir.extracted.rate_unit, hir.extracted.slots.length], ["permanent", "ca", 180000, "month", 0]);
  const av = await moderateListing("AVAILABLE FOR LOCUM\nRole: Doctor\nName: Dr Aina\nArea: Petaling Jaya, Selangor\nDate: 20/12/2026\nTime: full day\nRate: RM45/hr\nAPC valid until: 31/12/2027", { now });
  assertEquals([av.extracted.kind, av.extracted.contact_name, av.extracted.slots.map((s) => s.date)], ["available", "Dr Aina", ["2026-12-20"]]);
});

Deno.test("backfill regressions (Nov 2026 export): address ≠ date, dotted/BM/930am times, Medileaf", () => {
  const ref = new Date("2026-11-04T00:00:00Z");
  const a = extract("LOCUM DOCTOR\n📍 No. 25-G, Jalan Camar 4/5A, Seksyen 4, 47810 Petaling Jaya\n📆 07 November 2026\n⏰ 09:00 AM - 05:00 PM", ref);
  assertEquals(a.slots.map((s) => s.date), ["2026-11-07"]);
  const b = extract("Klinik X\n📍L2-15, Level 2, Melawati Mall\n📆 8/11/2026\n⏰ 10.00am-7.00pm", ref);
  assertEquals([b.slots[0].start, b.slots[0].end], ["10:00", "19:00"]);
  const c = extract("LOCUM Clinic Assistant\nSabtu, 5 December 2026 (11.30 pagi - 9 malam)", ref);
  assertEquals([c.slots[0].start, c.slots[0].end], ["11:30", "21:00"]);
  assertEquals(extract("locum doctor 21/11/2026 930am to 630pm", ref).slots[0].start, "09:30");
  assertEquals(extract("Location : Klinik Medileaf Semenyih\nlocum doctor", ref).clinic_name, "Klinik Medileaf Semenyih");
});

Deno.test("backfill regressions 2: BM hiring, WhatsApp *_bold_*, '26 27 Dec', district names, bare RM450 = day, dental post = R1", async () => {
  const ref = new Date("2026-11-24T00:00:00Z");
  const a = extract("🌟 JAWATAN KOSONG: PEMBANTU KLINIK 🌟\nKlinik MyMedic Melati\nGaji: RM1700 - RM2000", ref);
  assertEquals([a.kind, a.role_needed, a.rate_unit], ["permanent", "ca", "month"]);
  assertEquals(extract("*_LOCUM DOCTOR NEEDED_*\nKlinik Dr Rokiah", ref).kind, "locum_vacancy");
  assertEquals(extract("26 27 Dec (weekend)\nLocum doctor needed", ref).slots.map((s) => s.date), ["2026-12-26", "2026-12-27"]);
  assertEquals(extract("Location : Klinik Addin Hulu Langat\nlocum doctor", ref).state, "Selangor");
  assertEquals(extract("Locum doctor need\n7th November\nRM450", ref).rate_unit, "day");
  assertEquals((await moderateListing("JOB VACANCY DENTAL SURGEON KLINIK PERGIGIAN SETIA JOHOR gaji RM15,000")).code, "R1");
});

Deno.test("backfill regressions 3: Seksyen ≠ town, BTHO, 9-1 ≠ date, Location ≠ clinic, UNIMED KLINIK", () => {
  const ref = new Date("2026-11-27T00:00:00Z");
  assert(extract("Klinik Tulen, Bandar Baru Bangi\nSeksyen 8 locum doctor", ref).area !== "Seksyen");
  assertEquals(extract("Klinik Tulen, Bandar Tun Hussien Onn (BTHO)\nCheras, Selangor\nlocum Clinic Assistant", ref).state, "Selangor");
  assertEquals(extract("Locum doctor Klinik Kencana Medical\n5/12 : 9-6 and 9-1\nRM35/hour", ref).slots.map((s) => s.date), ["2026-12-05"]);
  assertEquals(extract("Clinic Assistant locum\n📍 Location: Bandar Dato Onn ,JOHOR BAHRU\n29/11/2026", ref).clinic_name, undefined);
  const u = extract("LOCUM DOCTOR NEEDED\n📍 KLINIK UNIMED BANDAR SERI PUTRA\n15 NOVEMBER", ref);
  assertEquals([u.clinic_name, u.state], ["KLINIK UNIMED BANDAR SERI PUTRA", "Selangor"]);
});

Deno.test("backfill regressions 4: postcode beats town, gazetteer gaps, year ≠ 1000, clinic names", async () => {
  const ref = new Date("2026-11-20T00:00:00Z");
  assertEquals(findPlace("Jln Gombak, Kampung Kuantan, 53000 Kuala Lumpur").state, "Kuala Lumpur");
  assertEquals(findPlace("Klinik Qistina,Seri Kembangan").state, "Selangor");
  assertEquals(findPlace("KLINIK MOONLIGHT RAUB").state, "Pahang");
  assertEquals(findPlace("ORACARE, ARENA XCHANGE, KOTA WARISAN").state, "Selangor");
  const x = extract("8,9,10 december\n1000-1400\nRM35/hr or 35%\nKLINIK FATIN WANGSA MAJU", ref);
  assertEquals(x.slots.map((s) => s.date), ["2026-12-08", "2026-12-09", "2026-12-10"]);
  assertEquals((await moderateListing("8,9,10 december\n1000-1400\nRM35/hr or 35% whichever is higher\nKLINIK FATIN WANGSA MAJU", { now: ref })).decision, "review");
  assertEquals(extract("🩺 MALLI MEDICAL\nSETIA TROPIKA | JOHOR BAHRU\nMalaysia Book of Records\nYour Smile, Our Priority.\nWE ARE HIRING", ref).clinic_name, "MALLI MEDICAL");
  assertEquals(extract("URGENT / HIRING] Locum Clinic Assistant (Clinic Assistant)\nDate: 9 Nov", ref).clinic_name, undefined);
  assertEquals(extract("📍KLINIK \nMOONLIGHT RAUB\nlocum doctor", ref).clinic_name, "KLINIK MOONLIGHT RAUB");
});

Deno.test("backfill regressions 5: written state beats postcode; 'KP' = Klinik", () => {
  assertEquals(findPlace("Jalan Sibu, Taman Wahyu, 68100, WP Kuala Lumpur.").state, "Kuala Lumpur");
  assertEquals(findPlace("Klinik Kheng Cheras , Selangor\nDATARAN C180, 43200 Cheras").state, "Selangor");
  assertEquals(extract("URGENT LOCUM DOCTOR NEEDED\n📍KP Mediloft Jade Hills, Kajang").clinic_name, "Klinik Mediloft Jade Hills");
});

Deno.test("backfill regressions 6: 'valid APC needed for 27/11/26', spaced dates, Cybersouth/Senawang", () => {
  const ref = new Date("2026-11-26T00:00:00Z");
  const a = extract("URGENT Medical locum with valid APC needed for 27/11/26 (Friday) from 6pm until 9pm at Klinik Prima Senawang.", ref);
  assertEquals([a.role_needed, a.slots[0]?.date, a.slots[0]?.start, a.state], ["doctor", "2026-11-27", "18:00", "Negeri Sembilan"]);
  assertEquals(extract("AVAILABLE FOR LOCUM\nAPC valid until: 31/12/2027\nDate: 5/12", ref).slots.map((s) => s.date), ["2026-12-05"]);
  assertEquals(extract("LOCUM Clinic Assistant\n14 / 11 / 2026 (9am - 5pm)", ref).slots[0]?.date, "2026-11-14");
  assertEquals(findPlace("Klinik DENTES Cybersouth").state, "Selangor");
});

Deno.test("owner revisions D-30: gender preference OK, clinic sale → admin review, KP = Klinik, valid APC → requirements", async () => {
  const ref = new Date("2026-11-26T00:00:00Z");
  const f = await moderateListing("We Are Hiring Clinic Assistant (Female only)\nKlinik Suriani, Ampang\nGaji RM1800", { now: ref });
  assert(f.decision !== "reject" && !f.flags.includes("discriminatory"), JSON.stringify(f));
  assertEquals((await moderateListing("Chinese only Clinic Assistant\nKlinik X, Ampang\nGaji RM1800", { now: ref })).code, "R5");
  const s = await moderateListing("🏢 KLINIK UNTUK DIJUAL DI KEMAMAN, TERENGGANU\nLokasi: Taman Chukai Utama", { now: ref });
  assertEquals([s.decision, s.flags.includes("clinic_sale")], ["review", true]);
  assertEquals(extract("LOCUM DOCTOR\n📍KP Mediloft Jade Hills, Kajang", ref).clinic_name, "Klinik Mediloft Jade Hills");
  assertEquals(extract("PEMBANTU KLINIK TETAP DIPERLUKAN", ref).role_needed, "ca");
  assertEquals(extract("Locum Medical Assistant (PPP) needed 12 Dec RM30/hr", ref).role_needed, "ma");
  assertEquals(extract("URGENT Medical locum with valid APC needed for 27/11/26 at Klinik Prima Senawang", ref).requirements, "Valid APC required");
});

Deno.test("D-31: marital + gender preferences are card notes, not R5", async () => {
  const t = "We Are Hiring Clinic Assistant (Female only)\nKlinik Suriani, Ampang\nGaji RM2,200\n✅ Team player\n✅ Preferable single";
  const m = await moderateListing(t, { now: new Date("2026-11-20T00:00:00Z") });
  assert(m.decision !== "reject", JSON.stringify(m.flags));
  assert(/single/i.test(m.extracted.requirements ?? "") && /Female only/.test(m.extracted.requirements ?? ""), m.extracted.requirements);
  assertEquals((await moderateListing("Locum doctor KL 12 Dec RM40/hr, Muslim only")).code, "R5");
});

Deno.test("D-42 APC free text: dd/mm/yyyy, dd-mm-yy, mm/yyyy, month names", () => {
  assertEquals(parseApc("31/12/2026"), "2026-12-31");
  assertEquals(parseApc("31-12-26"), "2026-12-31");
  assertEquals(parseApc("12/2027"), "2027-12-31");
  assertEquals(parseApc("Dec 2027"), "2027-12-31");
  assertEquals(parseApc("31 December 2027"), "2027-12-31");
  assertEquals(parseApc("hello"), null);
});

Deno.test("Tg: network error is retried, then returns ok:false without leaking the token", async () => {
  const { Tg } = await import("../_shared/tg.ts");
  let n = 0; const warns: string[] = []; const w = console.warn; console.warn = (m: string) => warns.push(m);
  const f = (async (url: string) => { n++; throw new TypeError(`error sending request for ${url}: connection reset`); }) as typeof fetch;
  const r = await new Tg("123:SECRET-tok", f, 0).call("deleteMessage", {});
  console.warn = w;
  assertEquals(r.ok, false); assertEquals(n, 3);
  assert(warns.length === 3 && warns.every((m) => !m.includes("SECRET")), warns.join("|"));
});

Deno.test("events: fixed-format date only (DD/MM/YYYY), real + future dates, optional range and time", async () => {
  const { parseEventPost } = await import("../bot/promo.ts");
  const now = new Date("2026-12-08T04:00:00Z");
  const ok = parseEventPost("Title: Endo Day\nDate: 19/12/2026 - 20/12/2026\nTime: 09:00 - 17:00\nVenue: Online (Zoom)\nFee: Free\nCPD points: 5\nHow to register: https://x.my/reg", now) as any;
  assertEquals(ok.day, "2026-12-19"); assertEquals(ok.end.toISOString(), "2026-12-20T09:00:00.000Z"); assertEquals(ok.fee_sen, 0); assertEquals(ok.online, true); assertEquals(ok.cpd, "5"); assertEquals(ok.url, "https://x.my/reg");
  for (const bad of ["Title: A\nDate: 19 Dec 2026", "Title: A\nDate: next Saturday", "Title: A\nDate: 31/02/2027", "Title: A\nDate: 1/12/2026", "Date: 19/12/2026", "Title: A\nTime: 9am"])
    assert("error" in parseEventPost(bad, now), bad);
});

Deno.test("clinic: any name after a Clinic label is accepted (owner 8 Dec)", async () => {
  const { extractClinic } = await import("../_shared/extract.ts");
  assertEquals(extractClinic("Clinic name: Ceria\nRate RM40"), "Ceria");
  assertEquals(extractClinic("Nama klinik: Gigi Ana"), "Gigi Ana");
  assertEquals(extractClinic("Clinic: ABC"), "ABC");
  assertEquals(extractClinic("Location: Bandar Dato Onn"), undefined);
});

Deno.test("time: '9:30PM - 6:30PM' typo = morning start; real overnight kept", () => {
  assertEquals(extractTime("9:30PM - 6:30PM"), { part: "custom", start: "09:30", end: "18:30" });
  assertEquals(extractTime("11.00pm – 7.00pm"), { part: "custom", start: "11:00", end: "19:00" });
  assertEquals(extractTime("10pm-6am"), { part: "custom", start: "22:00", end: "06:00" });
});

Deno.test("D-53: applicant summary passes self-declared numbers, never a 'verified' claim", () => {
  const s = applicantSummary({ display_name: "Dr A", segment: "gp", verification_status: "verified", mdc_reg_no: "12345", apc_no: "13093" } as never);
  assert(s.includes("🔢 MMC 12345 · APC 13093 (self-declared)"));
  assert(!s.includes("verified"));
});

Deno.test("Tg: FormData body is sent as multipart (no JSON header)", async () => {
  const { Tg } = await import("../_shared/tg.ts");
  let seen: RequestInit | undefined;
  const f = (async (_u: string, init: RequestInit) => { seen = init; return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } })); }) as typeof fetch;
  const fd = new FormData(); fd.append("chat_id", "1"); fd.append("photo", new Blob([new Uint8Array([1])]), "x.jpg");
  const r = await new Tg("1:T", f, 0).call("sendPhoto", fd);
  if (!r.ok || !(seen?.body instanceof FormData) || seen?.headers) throw new Error("multipart not passed through");
});

Deno.test("templates fit Telegram copy_text (≤256 chars)", async () => {
  const { TEMPLATES } = await import("../_shared/copy.ts");
  for (const [k, t] of Object.entries(TEMPLATES)) if ([...t.body].length > 256) throw new Error(`${k} template is ${[...t.body].length} chars`);
});
