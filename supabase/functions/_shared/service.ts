// Domain service shared by bot, api and cron. Business rules are enforced in Postgres (triggers);
// this layer orchestrates: listings ↔ cards ↔ alerts ↔ applications ↔ events.
import type { Sql } from "./db.ts";
import { Tg, kb } from "./tg.ts";
import type { Env } from "./env.ts";
import type { Extracted } from "./extract.ts";
import { type ModerationResult, sha256, type Classifier } from "./moderate.ts";
import { cardKeyboard, renderCard, renderEvent, renderCalendar, topicKey, type CardListing, type CardEvent, fmtSlot, fmtRate, place, esc } from "./card.ts";

// deno-lint-ignore no-explicit-any
type Any = any;
export interface Ctx { sql: Sql; tg: Tg; env: Env; classifier?: Classifier; now?: () => Date }

export type Profile = {
  id: string; tg_user_id: string | null; tg_started_bot: boolean; display_name: string | null; full_name: string | null;
  phone: string | null; role: string | null; segment: string | null; apc_expiry: Date | null; onboarded_at: Date | null;
  banned_at: Date | null; erased_at: Date | null; verification_status: string; home_region_id: number | null; strikes: number;
  rating_avg: string | null; rating_count: number; specialty: string | null; years_experience: number | null; tg_username: string | null;
  cv_file_id?: string | null; cv_file_name?: string | null;
};

// ───────── profiles ─────────
export async function upsertTgProfile(ctx: Ctx, u: { id: number; first_name?: string; last_name?: string; username?: string }, startedBot = false): Promise<Profile> {
  const name = [u.first_name, u.last_name].filter(Boolean).join(" ").slice(0, 60) || null;
  const [p] = await ctx.sql<Profile[]>`
    insert into profiles (tg_user_id, tg_username, display_name, tg_started_bot)
    values (${u.id}, ${u.username ?? null}, ${name}, ${startedBot})
    on conflict (tg_user_id) do update set
      tg_username = excluded.tg_username,
      display_name = coalesce(profiles.display_name, excluded.display_name),
      tg_started_bot = profiles.tg_started_bot or excluded.tg_started_bot
    returning *`;
  return p;
}

export async function profileByTg(ctx: Ctx, tgId: number): Promise<Profile | undefined> {
  const [p] = await ctx.sql<Profile[]>`select * from profiles where tg_user_id = ${tgId} and erased_at is null`;
  return p;
}

export async function hasConsent(ctx: Ctx, profileId: string): Promise<boolean> {
  const [r] = await ctx.sql`select granted from consent_current where profile_id = ${profileId} and purpose = 'platform_use'`;
  return !!r?.granted;
}

export async function recordConsent(ctx: Ctx, profileId: string, purpose: string, granted: boolean, channel: "telegram" | "web", version: string, basis: "explicit" | "conduct" = "explicit") {
  await ctx.sql`insert into consent_log (profile_id, purpose, granted, notice_version, channel, basis)
                values (${profileId}, ${purpose}::consent_purpose, ${granted}, ${version}, ${channel}::source_channel, ${basis})`;
}

export async function regionIds(ctx: Ctx, state?: string | null, district?: string | null): Promise<{ state_id: number | null; district_id: number | null }> {
  if (!state) return { state_id: null, district_id: null };
  const [s] = await ctx.sql`select id from regions where level = 1 and country_code = 'MY' and lower(name) = lower(${state})`;
  if (!s) return { state_id: null, district_id: null };
  if (!district) return { state_id: s.id, district_id: null };
  const [d] = await ctx.sql`select id from regions where level = 2 and parent_id = ${s.id} and lower(name) = lower(${district})`;
  return { state_id: s.id, district_id: d?.id ?? null };
}

// ───────── moderation log ─────────
export async function logModeration(ctx: Ctx, subject: { type: string; id?: string; tgUserId?: number }, raw: string, m: ModerationResult, dryRun: boolean) {
  await ctx.sql`insert into moderation_log (subject_type, subject_id, tg_user_id, input_sha256, redacted_text, prefilter_hits, model,
      decision, rejection_code, confidence, flags, extracted, dry_run, latency_ms)
    values (${subject.type}, ${subject.id ?? null}, ${subject.tgUserId ?? null}, ${await sha256(raw)}, ${m.pre.redacted.slice(0, 4000)},
      ${m.pre.hits}, ${m.model ?? null}, ${m.decision}, ${m.code ?? null}, ${m.confidence.toFixed(3)}, ${m.flags},
      ${ctx.sql.json(JSON.parse(JSON.stringify(m.extracted)))}, ${dryRun}, ${m.latency_ms ?? null})`;
}

// ───────── listings ─────────
export interface ListingInput extends Partial<Extracted> { notes?: string; clinic_org_id?: string | null }

export async function createListing(ctx: Ctx, posterId: string, x: ListingInput, opts: { source: "telegram" | "web"; raw?: string; status: "draft" | "pending_review"; missing?: string[] }) {
  const { state_id, district_id } = await regionIds(ctx, x.state, x.district);
  return await ctx.sql.begin(async (sql) => {
    const [l] = await sql`
      insert into listings (kind, role_needed, specialty, poster_id, clinic_org_id, clinic_name, contact_name, state_id, district_id, area,
        rate_amount_sen, rate_unit, rate_percent, rate_note, requirements, notes, status, missing_fields, source, raw_text)
      values (${x.kind ?? "locum_vacancy"}::listing_kind, ${x.role_needed ?? "doctor"}::role_needed, ${x.specialty ?? null}, ${posterId},
        ${x.clinic_org_id ?? null}, ${x.clinic_name ?? null}, ${x.contact_name ?? null}, ${state_id}, ${district_id}, ${x.area ?? null},
        ${x.rate_amount_sen ?? null}, ${x.rate_unit ?? null}::rate_unit, ${x.rate_percent ?? null}, ${x.rate_note ?? null},
        ${x.requirements ?? null}, ${x.notes ?? null}, ${opts.status}::listing_status, ${opts.missing ?? []}, ${opts.source}::source_channel,
        ${opts.raw ?? null})
      returning id, ref`;
    for (const s of x.slots ?? []) {
      await sql`insert into listing_slots (listing_id, slot_date, part, start_time, end_time)
                values (${l.id}, ${s.date}, ${s.part}::day_part, ${s.start ?? null}, ${s.end ?? null}) on conflict do nothing`;
    }
    return l as { id: string; ref: string };
  });
}

/** Duplicate guard (R8, system only): same poster, same role, same first slot date, same clinic + area, still open.
 *  Clinic/area matter: one coordinator posts several branches (Tulen Wangsa Maju + Tulen Kinrara) for the same Sunday. */
export async function findDuplicate(ctx: Ctx, posterId: string, x: ListingInput): Promise<string | null> {
  const first = x.slots?.[0]?.date;
  if (!first) return null;
  const [d] = await ctx.sql`select l.ref from listings l join listing_slots s on s.listing_id = l.id
    where l.poster_id = ${posterId} and l.status = 'open' and l.role_needed = ${x.role_needed ?? "doctor"}::role_needed and s.slot_date = ${first}
      and lower(coalesce(l.clinic_name, '')) = lower(${x.clinic_name ?? ""}) and lower(coalesce(l.area, '')) = lower(${x.area ?? ""}) limit 1`;
  return d?.ref ?? null;
}

export async function cardRow(ctx: Ctx, ref: string): Promise<(CardListing & { tg_message_id: string | null; tg_thread_id: string | null; id: string; poster_id: string }) | undefined> {
  const [r] = await ctx.sql`
    select l.id, l.poster_id, l.tg_message_id, l.tg_thread_id, l.status, pl.ref, pl.kind, pl.role_needed, pl.specialty, pl.clinic_name,
           pl.clinic_verified, pl.poster_verified, pl.contact_name, pl.state, pl.district, pl.area, pl.rate_amount_sen, pl.rate_unit,
           pl.rate_percent::text as rate_percent, pl.rate_note, pl.requirements, pl.notes, pl.slots, pl.rating_avg, pl.rating_count
      from listings l
      left join public_listings pl on pl.ref = l.ref
     where l.ref = ${ref}`;
  if (!r) return undefined;
  if (!r.ref) {   // not yet public (draft/review): build from base row
    const [b] = await ctx.sql`select l.*, s.name state, d.name district, l.rate_percent::text rate_percent,
        (select coalesce(jsonb_agg(jsonb_build_object('date', slot_date, 'part', part, 'start', to_char(start_time,'HH24:MI'), 'end', to_char(end_time,'HH24:MI')) order by slot_date),'[]') from listing_slots where listing_id = l.id) slots
      from listings l left join regions s on s.id = l.state_id left join regions d on d.id = l.district_id where l.ref = ${ref}`;
    return { ...b, slots: b.slots } as never;
  }
  return { ...r, status: r.status } as never;
}

export async function topic(ctx: Ctx, key: string): Promise<{ chat_id: number; thread_id: number } | undefined> {
  const [t] = await ctx.sql`select chat_id, thread_id from tg_topics where key = ${key}`;
  return t ? { chat_id: Number(t.chat_id), thread_id: Number(t.thread_id) } : undefined;
}

export const groupLink = (env: Env, msgId: number | string) => `https://t.me/${env.TG_GROUP_USERNAME}/${msgId}`;

/** Publish or edit a listing card in its topic (status edited in place, never reposted). */
export async function syncCard(ctx: Ctx, ref: string, opts: { silent?: boolean } = {}): Promise<void> {
  const l = await cardRow(ctx, ref);
  if (!l) return;
  const text = renderCard(l);
  const markup = cardKeyboard(l, ctx.env.TG_BOT_USERNAME, ctx.env.WEB_URL);
  if (l.tg_message_id) {
    await ctx.tg.edit(ctx.env.TG_GROUP_ID, Number(l.tg_message_id), text, { reply_markup: markup });
  } else if (l.status === "open") {
    const t = await topic(ctx, topicKey(l));
    const res = await ctx.tg.send(t?.chat_id ?? ctx.env.TG_GROUP_ID, text, { message_thread_id: t?.thread_id, reply_markup: markup, ...(opts.silent ? { disable_notification: true } : {}) });
    if (res.ok && res.result) {
      await ctx.sql`update listings set tg_message_id = ${res.result.message_id}, tg_thread_id = ${t?.thread_id ?? null} where id = ${l.id}`;
    } else return;
  }
  await ctx.sql`update listings set card_synced_at = now() where id = ${l.id}`;
}

export async function publishListing(ctx: Ctx, id: string): Promise<string> {
  const [l] = await ctx.sql`select ref from fn_publish_listing(${id})`;
  await syncCard(ctx, l.ref);
  await flushAlerts(ctx, 60);
  return l.ref;
}

export async function setListingStatus(ctx: Ctx, ref: string, actorProfileId: string, status: "filled" | "cancelled" | "open", isAdmin = false) {
  const r = await ctx.sql`update listings set status = ${status}::listing_status
     where ref = ${ref} and (poster_id = ${actorProfileId} or ${isAdmin})
       and status in ('open','filled','pending_review','draft') returning id`;
  if (!r.length) throw Object.assign(new Error("You can only change your own open listings."), { code: "P0001" });
  await syncCard(ctx, ref);
  if (status !== "open") await closePendingApplications(ctx, ref, status);
}

// Job filled/cancelled → close pending applications and tell each applicant (no dangling "applied").
async function closePendingApplications(ctx: Ctx, ref: string, status: "filled" | "cancelled") {
  const rows = await ctx.sql`
    update applications a set status = 'declined' from listings l
     where l.id = a.listing_id and l.ref = ${ref} and a.status in ('applied','shortlisted')
    returning (select tg_user_id from profiles p where p.id = a.applicant_id and p.tg_started_bot) tg`;
  const why = status === "filled" ? "has been filled" : "was cancelled by the poster";
  for (const r of rows) {
    if (!r.tg) continue;
    await ctx.tg.send(Number(r.tg), `ℹ️ Job <b>${ref}</b> ${why}. Your application is closed.`,
      { reply_markup: kb([[{ text: "🔎 More jobs", web_app: `${ctx.env.WEB_URL}/#/jobs` }]]) });
  }
}

// ───────── alerts ─────────
export async function flushAlerts(ctx: Ctx, limit = 200): Promise<number> {
  const rows = await ctx.sql`
    select d.id, p.tg_user_id, l.ref from alert_deliveries d
      join profiles p on p.id = d.profile_id join listings l on l.id = d.listing_id
     where d.status = 'queued' and l.status = 'open' order by d.id limit ${limit}`;
  let sent = 0;
  for (const r of rows) {
    const l = await cardRow(ctx, r.ref);
    if (!l) continue;
    const text = `🔔 <b>New job matching your alert</b>\n\n${renderCard(l)}`;
    const res = await ctx.tg.send(Number(r.tg_user_id), text, {
      reply_markup: kb([[{ text: l.kind === "available" ? "📩 Contact" : "✋ Apply", data: `ap:${l.ref}` }, { text: "🔕 Manage alerts", data: "al:list" }]]),
    });
    await ctx.sql`update alert_deliveries set status = ${res.ok ? "sent" : "failed"}, sent_at = now() where id = ${r.id}`;
    if (res.ok) sent++;
    if (res.error_code === 403) await ctx.sql`update profiles set tg_started_bot = false where tg_user_id = ${r.tg_user_id}`;
  }
  return sent;
}

// ───────── applications (bot relay) ─────────
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** 2026-12-18 → "Fri 18 Dec" */
export const fmtDay = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); return `${DOW[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };

/** slotDate (D-49): apply for one date of a multi-date listing (web card per date); omitted = whole listing. */
export async function applyToListing(ctx: Ctx, ref: string, applicant: Profile, message?: string, slotDate?: string): Promise<{ id: string; delivered: boolean }> {
  const [l] = await ctx.sql`select id, poster_id, kind, tg_message_id, tg_thread_id, applicant_nudged_at from listings where ref = ${ref}`;
  if (!l) throw Object.assign(new Error("Listing not found."), { code: "P0001" });
  const [a] = await ctx.sql`insert into applications (listing_id, applicant_id, message, slot_date) values (${l.id}, ${applicant.id}, ${message ?? null}, ${slotDate ?? null})
                            on conflict do nothing returning id`;
  if (!a) throw Object.assign(new Error(slotDate ? `You have already applied for ${fmtDay(slotDate)}.` : "You have already applied to this listing."), { code: "P0001" });
  const [poster] = await ctx.sql`select tg_user_id, tg_started_bot, display_name from profiles where id = ${l.poster_id}`;
  const summary = applicantSummary(applicant);
  let delivered = false;
  if (poster?.tg_started_bot) {
    const r = await ctx.tg.send(Number(poster.tg_user_id),
      `📥 <b>New ${l.kind === "available" ? "clinic interest" : "applicant"} for ${ref}</b>${slotDate ? `\n📅 For <b>${fmtDay(slotDate)}</b> only` : ""}\n\n${summary}${message ? `\n💬 ${esc(message)}` : ""}\n\nAccept to share contact details with each other.\n<i>⚠️ LocumJom does not verify applicants. Check their MMC / APC yourself before engaging.</i>`,
      { reply_markup: kb([[{ text: "✅ Accept", data: `acc:${a.id}` }, { text: "❌ Decline", data: `dec:${a.id}` }],
        [...(applicant.cv_file_id ? [{ text: "📄 View CV", data: `cv:${a.id}` }] : []), { text: "📋 All applicants", web_app: `${ctx.env.WEB_URL}/#/my` }]]) });
    delivered = !!r.ok;
    if (r.error_code === 403) await ctx.sql`update profiles set tg_started_bot = false where id = ${l.poster_id}`;
  }
  // Poster never started the bot (or blocked it): one group nudge under the card, max 1 per 12 h, auto-deleted after 12 h.
  if (!delivered && poster?.tg_user_id && l.tg_message_id &&
      (!l.applicant_nudged_at || Date.now() - new Date(l.applicant_nudged_at).getTime() > 12 * 3600_000)) {
    const [{ n }] = await ctx.sql`select count(*)::int n from applications where listing_id = ${l.id} and status in ('applied','shortlisted')`;
    const r = await ctx.tg.send(ctx.env.TG_GROUP_ID,
      `📥 <a href="tg://user?id=${poster.tg_user_id}">${esc(poster.display_name ?? "Poster")}</a>, ${n} ${n === 1 ? "person has" : "people have"} applied to <b>${ref}</b>. Tap below to see them privately.`,
      { message_thread_id: l.tg_thread_id ? Number(l.tg_thread_id) : undefined, reply_parameters: { message_id: Number(l.tg_message_id), allow_sending_without_reply: true },
        disable_notification: false, reply_markup: kb([[{ text: "📩 See applicants", url: `https://t.me/${ctx.env.TG_BOT_USERNAME}?start=mg_${ref}` }]]) });
    if (r.ok && r.result) {
      await ctx.sql`update listings set applicant_nudged_at = now() where id = ${l.id}`;
      await scheduleDelete(ctx, ctx.env.TG_GROUP_ID, r.result.message_id, 12 * 3600);
    }
  }
  return { id: a.id, delivered };
}

// ───────── CV (D-36) ─────────
export const CV_MIME = ["application/pdf", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "image/jpeg", "image/png"];
export const CV_MAX_BYTES = 10 * 1024 * 1024;

/** Send an applicant's CV to the poster of that listing (or an admin). Only the poster/admin can request it. */
export async function sendCv(ctx: Ctx, appId: string, actor: Profile, isAdmin = false): Promise<void> {
  const [a] = await ctx.sql`select l.ref, l.poster_id, pr.cv_file_id, pr.display_name from applications a
      join listings l on l.id = a.listing_id join profiles pr on pr.id = a.applicant_id where a.id = ${appId}`;
  if (!a || (a.poster_id !== actor.id && !isAdmin)) throw Object.assign(new Error("Not your listing."), { code: "P0001" });
  if (!a.cv_file_id) throw Object.assign(new Error("This applicant has not uploaded a CV."), { code: "P0001" });
  const r = await ctx.tg.doc(Number(actor.tg_user_id), a.cv_file_id, `📄 CV · ${esc(a.display_name ?? "Applicant")} · applicant for <b>${a.ref}</b>\nConfidential: use only to assess this application.`);
  if (!r.ok) throw Object.assign(new Error(`Start @${ctx.env.TG_BOT_USERNAME} in Telegram to receive CVs.`), { code: "P0001" });
}

export function applicantSummary(p: Partial<Profile>): string {
  const seg: Record<string, string> = { gp: "Doctor (GP / MO)", specialist: "Specialist", locum_ca: "Clinic assistant", locum_ma: "Medical assistant (PPP)",
    clinic_provider: "Clinic owner", clinic_manager: "Clinic manager" };
  const lines = [`👤 <b>${esc(p.display_name ?? "Member")}</b>`];
  // D-53: numbers are self-declared (not checked by LocumJom); passed to the job provider to check themselves
  const q = p as Partial<Profile> & { mdc_reg_no?: string | null; apc_no?: string | null; ca_cert_no?: string | null };
  const reg = [q.mdc_reg_no && `MMC ${esc(q.mdc_reg_no)}`, q.apc_no && `APC ${esc(q.apc_no)}`, q.ca_cert_no && `CA cert ${esc(q.ca_cert_no)}`].filter(Boolean);
  if (p.segment) lines.push(`🎓 ${seg[p.segment] ?? p.segment}${p.specialty ? ` · ${esc(p.specialty)}` : ""}`);
  if (p.apc_expiry) { const d = new Date(p.apc_expiry as unknown as string); lines.push(`🪪 APC active for ${d.getUTCFullYear()} (self-declared)`); }
  if (reg.length) lines.push(`🔢 ${reg.join(" · ")} (self-declared)`);
  if (p.years_experience != null) lines.push(p.years_experience === 0 ? "🗓 No prior experience (new)" : `🗓 ${p.years_experience}${p.years_experience >= 10 ? "+" : ""} year${p.years_experience === 1 ? "" : "s"} experience`);
  if (p.rating_count) lines.push(`⭐ ${Number(p.rating_avg).toFixed(1)} (${p.rating_count} reviews)`);
  if (p.cv_file_id) lines.push("📄 CV attached");
  return lines.join("\n");
}

/** F0007: poster records the outcome of an accepted job (bot + web share this). */
export async function markOutcome(ctx: Ctx, appId: string, posterId: string, status: "completed" | "no_show") {
  const r = await ctx.sql`update applications a set status = ${status}::app_status from listings l
      where a.id = ${appId} and l.id = a.listing_id and l.poster_id = ${posterId} and a.status in ('accepted','completed','no_show') returning a.id`;
  if (!r.length) throw Object.assign(new Error("Only an accepted applicant on your own listing can be marked."), { code: "P0001" });
}

export async function decideApplication(ctx: Ctx, appId: string, actor: Profile, accept: boolean, isAdmin = false) {
  const [a] = await ctx.sql`
    select a.id, a.status, a.slot_date::text slot_date, l.ref, l.poster_id, l.clinic_name, l.contact_name, ap.tg_user_id ap_tg, ap.phone ap_phone, ap.display_name ap_name,
           ap.tg_username ap_user, po.tg_user_id po_tg, po.phone po_phone, po.display_name po_name, po.tg_username po_user
      from applications a join listings l on l.id = a.listing_id
      join profiles ap on ap.id = a.applicant_id join profiles po on po.id = l.poster_id
     where a.id = ${appId}`;
  if (!a || (a.poster_id !== actor.id && !isAdmin)) throw Object.assign(new Error("Not your listing."), { code: "P0001" });
  if (!["applied", "shortlisted"].includes(a.status)) throw Object.assign(new Error("Already decided."), { code: "P0001" });
  await ctx.sql`update applications set status = ${accept ? "accepted" : "declined"}::app_status where id = ${appId}`;
  // phone is optional → always include a Telegram way to reach the other side
  const contact = (name: string, phone: string | null, user: string | null, tg?: string | null) =>
    [esc(name ?? "Member"), phone ? `📞 ${esc(phone)}` : null, user ? `💬 @${esc(user)}` : tg ? `💬 <a href="tg://user?id=${tg}">Message on Telegram</a>` : null].filter(Boolean).join("\n");
  if (accept) {
    await ctx.tg.send(Number(a.ap_tg), `🎉 <b>${a.ref}${a.slot_date ? ` (${fmtDay(a.slot_date)})` : ""}: you were accepted.</b>\n\n${a.clinic_name ? `🏥 ${esc(a.clinic_name)}\n` : ""}${contact(a.contact_name ?? a.po_name, a.po_phone, a.po_user, a.po_tg)}\n\nPlease contact them to confirm the details.\n<i>⚠️ LocumJom does not verify job posts. Check the job and the clinic before you start.</i>`);
    await ctx.tg.send(Number(a.po_tg), `✅ <b>Accepted for ${a.ref}${a.slot_date ? ` (${fmtDay(a.slot_date)})` : ""}</b>\n\n${contact(a.ap_name, a.ap_phone, a.ap_user, a.ap_tg)}\n\n<i>⚠️ Details are self-declared. Check their MMC / APC yourself before engaging.</i>`,
      { reply_markup: kb([[{ text: "🔴 Mark listing filled", data: `ls:filled:${a.ref}` }]]) });
  } else {
    await ctx.tg.send(Number(a.ap_tg), `${a.ref}: the poster chose another candidate this time. Keep your 🔔 alerts on for new jobs.`);
  }
}

// ───────── events ─────────
export async function syncEvent(ctx: Ctx, id: string) {
  const [e] = await ctx.sql`select e.*, r.name state from events e left join regions r on r.id = e.state_id where e.id = ${id}`;
  if (!e) return;
  const card = { ...e, starts_at: new Date(e.starts_at).toISOString(), ends_at: e.ends_at ? new Date(e.ends_at).toISOString() : null } as unknown as CardEvent;
  const text = renderEvent(card);
  if (e.tg_message_id) await ctx.tg.edit(ctx.env.TG_GROUP_ID, Number(e.tg_message_id), text);
  else if (e.status === "approved") {
    const t = await topic(ctx, "events");
    const res = await ctx.tg.send(t?.chat_id ?? ctx.env.TG_GROUP_ID, text, { message_thread_id: t?.thread_id });
    if (res.ok && res.result) await ctx.sql`update events set tg_message_id = ${res.result.message_id}, tg_thread_id = ${t?.thread_id ?? null} where id = ${id}`;
  }
  await ctx.sql`update events set card_synced_at = now() where id = ${id}`;
}

export async function refreshCalendar(ctx: Ctx) {
  const evs = await ctx.sql`select ref, title, organiser_name, starts_at, is_online, state from public_events where starts_at < now() + interval '60 days' order by starts_at`;
  const text = renderCalendar(evs.map((e) => ({ ...e, starts_at: new Date(e.starts_at).toISOString() })) as CardEvent[], ctx.env.WEB_URL);
  const [kv] = await ctx.sql`select value from app_kv where key = 'calendar_msg'`;
  if (kv) { await ctx.tg.edit(ctx.env.TG_GROUP_ID, Number(kv.value.message_id), text); return; }
  const t = await topic(ctx, "events");
  if (!t) return;
  const res = await ctx.tg.send(t.chat_id, text, { message_thread_id: t.thread_id });
  if (res.ok && res.result) {
    await ctx.tg.call("pinChatMessage", { chat_id: t.chat_id, message_id: res.result.message_id, disable_notification: true });
    await ctx.sql`insert into app_kv (key, value) values ('calendar_msg', ${ctx.sql.json({ message_id: res.result.message_id })})
                  on conflict (key) do update set value = excluded.value`;
  }
}

// ───────── misc ─────────
export async function scheduleDelete(ctx: Ctx, chatId: number, messageId: number, afterSec: number) {
  await ctx.sql`insert into tg_cleanup values (${chatId}, ${messageId}, now() + ${afterSec + " seconds"}::interval) on conflict do nothing`;
}

export async function audit(ctx: Ctx, actor: string, action: string, entity: string, id?: string, data?: unknown) {
  await ctx.sql`insert into audit_log (actor, action, entity, entity_id, data) values (${actor}, ${action}, ${entity}, ${id ?? null}, ${data ? ctx.sql.json(data as never) : null})`;
}

export function listingLine(l: CardListing & { tg_message_id?: string | null }, env: Env): string {
  const head = `<b>${l.ref}</b> · ${l.role_needed === "doctor" ? "Doctor" : "Clinic Assistant"} · ${esc(place(l) || "-")}`;
  const when = l.slots?.length ? fmtSlot(l.slots[0]) + (l.slots.length > 1 ? ` (+${l.slots.length - 1})` : "") : l.kind === "permanent" ? "Permanent / part-time" : "";
  const link = l.tg_message_id ? ` · <a href="${groupLink(env, l.tg_message_id)}">card</a>` : "";
  return `${head}\n${when}\n💰 ${esc(fmtRate(l))}${l.clinic_name ? ` · 🏥 ${esc(l.clinic_name)}` : ""}${link}`;
}

/** D-45: only clinics, suppliers and event organisers post jobs (availability posts excluded). */
export async function canPostJobs(ctx: Ctx, profileId: string): Promise<boolean> {
  return (await postBlock(ctx, profileId)) === null;
}
/** Why a member can't post a job yet: 'role' (not clinic/supplier) · 'clinic' (clinic details missing, D-46) · null = can post. */
export async function postBlock(ctx: Ctx, profileId: string): Promise<"role" | "clinic" | null> {
  const [r] = await ctx.sql`select fn_has_role(${profileId}, 'supplier') s, fn_has_role(${profileId}, 'clinic') c, fn_clinic_ready(${profileId}) ready`;
  return r?.s || (r?.c && r?.ready) ? null : r?.c ? "clinic" : "role";
}

/** Member declares they post for a clinic / as supplier or event organiser. Keeps a doctor/Clinic Assistant primary role (multi-role, D-28). */
export async function addPostRole(ctx: Ctx, p: Profile, role: "clinic" | "supplier") {
  await ctx.sql`insert into profile_roles (profile_id, role, years_experience) values (${p.id}, ${role}::user_role, 0) on conflict do nothing`;
  if (!p.role) await ctx.sql`update profiles set role = ${role}::user_role, segment = ${role === "clinic" ? "clinic_provider" : "supplier"}::segment where id = ${p.id}`;
  await audit(ctx, String(p.tg_user_id), "post_role", "profile", p.id, { role });
}

/** MY mobile/landline typed as text → +60…, or null. Same rule as fn_submit_details. */
export function normPhone(t: string): string | null {
  let d = t.replace(/[\s().-]/g, "");
  if (/^\+?60/.test(d)) d = "0" + d.replace(/^\+?60/, "");
  return /^0[1-9][0-9]{7,9}$/.test(d) ? "+6" + d : null;
}
