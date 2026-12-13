// ✍️ Post Locum Job Listings intake: member posts any format → moderate → card in the right topic → raw deleted → poster told.
// INTAKE_DRY_RUN=true → classify + log only (Phase B gate: ≥90% field accuracy before going live).
import { moderateListing, isSpamMessage } from "../_shared/moderate.ts";
import { R_REPLY, FIELD_PROMPT, NOTICE_VERSION, RATE_HINT } from "../_shared/copy.ts";
import { esc, renderCard } from "../_shared/card.ts";
import { kb } from "../_shared/tg.ts";
import {
  type Ctx, type Profile, upsertTgProfile, logModeration, createListing, findDuplicate, publishListing, hasConsent,
  recordConsent, scheduleDelete, cardRow, audit, postBlock,
} from "../_shared/service.ts";
import { extract, extractDates, extractRate, extractTime, missingFields } from "../_shared/extract.ts";
import { STATE_NAMES } from "../_shared/geo.ts";
import { startClinic } from "./clinic.ts";
import { autoBan, requestStrikeReview } from "./members.ts";
import { prefilter } from "../_shared/moderate.ts";

// deno-lint-ignore no-explicit-any
type Msg = any;

export const POST_ROLE_Q = "Only clinics, suppliers and event organisers can post jobs. Who is this job post for?";
export const POST_ROLE_KB = kb([[{ text: "🏥 I'm posting for a clinic", data: "pr:clinic" }], [{ text: "🛍 Supplier / event organiser", data: "pr:supplier" }],
  [{ text: "🙋 I'm a doctor / MA / clinic assistant looking for work", data: "pr:no" }]]);

const mention = (u: { id: number; first_name?: string }) => `<a href="tg://user?id=${u.id}">${esc(u.first_name ?? "member")}</a>`;

export async function notifyPoster(ctx: Ctx, p: Profile, chatThread: number | undefined, text: string, markup?: unknown, ttl = 180) {
  if (p.tg_started_bot) {
    const r = await ctx.tg.send(Number(p.tg_user_id), text, markup ? { reply_markup: markup } : {});
    if (r.ok) return;
  }
  const r = await ctx.tg.send(ctx.env.TG_GROUP_ID, text, { message_thread_id: chatThread, ...(markup ? { reply_markup: markup } : {}) });
  if (r.ok && r.result) await scheduleDelete(ctx, ctx.env.TG_GROUP_ID, r.result.message_id, ttl);
}

/** D-57: strikes 1–2 just count. At 3 → one admin DM (Ban | Extend 1 final chance). On the final chance any breach = automatic ban, no warning.
 *  snippet = the offending text, REDACTED (prefilter) before it reaches any admin DM. */
export async function strike(ctx: Ctx, p: Profile, reason: string, snippet?: string): Promise<"banned" | "review" | "counted"> {
  const [r] = await ctx.sql`update profiles set strikes = strikes + 1 where id = ${p.id} and banned_at is null returning strikes, final_chance`;
  if (!r) return "banned";   // already banned
  await audit(ctx, "system", "strike", "profile", p.id, { reason });
  const trigger = { reason, snippet };
  if (r.final_chance) { await autoBan(ctx, Number(p.tg_user_id), p.display_name ?? "Member", `breach after final chance (${reason})`, snippet); return "banned"; }
  if (r.strikes >= 3) {
    const [first] = await ctx.sql`update profiles set strike_review_at = now() where id = ${p.id} and strike_review_at is null returning id`;
    if (first) { await requestStrikeReview(ctx, p, r.strikes, trigger); return "review"; }
  }
  return "counted";
}

/** D-57: spam / unsolicited message → ban + block + remove all their messages immediately. */
export async function spamBan(ctx: Ctx, p: Profile, reason: string, snippet?: string) {
  await autoBan(ctx, Number(p.tg_user_id), p.display_name ?? "Member", reason, snippet);
}

export async function handleIntake(ctx: Ctx, msg: Msg, opts: { viaDm?: boolean; kindHint?: "permanent" | "available" | "locum_vacancy"; roleHint?: "doctor" | "ca" | "ma" } = {}) {
  const text: string = msg.text ?? msg.caption ?? "";
  const from = msg.from;
  const thread = msg.message_thread_id;
  const dry = ctx.env.INTAKE_DRY_RUN && !opts.viaDm;
  const now = ctx.now?.() ?? new Date();
  const m = await moderateListing(text, { now, classifier: ctx.classifier, model: ctx.classifier ? "claude-haiku-5-5" : "rules", kindHint: opts.kindHint, roleHint: opts.roleHint });
  const p = await upsertTgProfile(ctx, from, opts.viaDm);
  await logModeration(ctx, { type: "listing", tgUserId: from.id }, text, m, dry);
  if (dry) return;
  if (!opts.viaDm) await ctx.tg.del(ctx.env.TG_GROUP_ID, msg.message_id);

  if (m.decision === "reject") {
    // D-57: spam (R2) = immediate ban; the model's R2 only counts at confidence >= 0.9, otherwise a normal strike
    if (m.code === "R2" && Number(m.confidence ?? 0) >= 0.9) return await spamBan(ctx, p, "R2", m.pre.redacted);
    if ((m.code === "R2" || m.code === "R9" || m.code === "R4") && (await strike(ctx, p, m.code, m.pre.redacted)) === "banned") return;
    await notifyPoster(ctx, p, thread, `${opts.viaDm ? "" : mention(from) + ", "}your post was not published.\n${R_REPLY[m.code ?? "R10"]}`);
    return;
  }
  const x = m.extracted;
  const dup = await findDuplicate(ctx, p.id, x);
  if (dup) {
    await notifyPoster(ctx, p, thread, `${R_REPLY.R8} (${dup})`);
    return;
  }
  // Poster consent: explicit if onboarded; otherwise by conduct (posted in the intake topic under the pinned notice)
  if (!(await hasConsent(ctx, p.id))) await recordConsent(ctx, p.id, "platform_use", true, "telegram", NOTICE_VERSION, "conduct");

  // D-45: job posts need a clinic / supplier role. Keep the text and ask once (1 tap), then post it.
  // D-46: a clinic without clinic details gives them first (name, phone, email), then the post goes live.
  const block = x.kind === "available" ? null : await postBlock(ctx, p.id);
  if (block) {
    const held = { text, kindHint: opts.kindHint ?? null, roleHint: opts.roleHint ?? null };
    await ctx.sql`insert into bot_state (tg_user_id, step, data) values (${p.tg_user_id}, 'post_role', ${ctx.sql.json(held as never)})
                  on conflict (tg_user_id) do update set step = excluded.step, data = excluded.data, updated_at = now()`;
    if (block === "clinic" && p.tg_started_bot) {
      await startClinic(ctx, p, "post", held);
      if (!opts.viaDm) await notifyPoster(ctx, { ...p, tg_started_bot: false }, thread, `${mention(from)}, I sent you a DM: add your clinic details and your post goes live.`, undefined, 120);
      return;
    }
    if (block === "role" && p.tg_started_bot && (await ctx.tg.send(Number(p.tg_user_id), POST_ROLE_Q, { reply_markup: POST_ROLE_KB })).ok) {
      if (!opts.viaDm) await notifyPoster(ctx, { ...p, tg_started_bot: false }, thread, `${mention(from)}, I sent you a DM: one tap to post your job.`, undefined, 120);
      return;
    }
    const r = await ctx.tg.send(ctx.env.TG_GROUP_ID, block === "clinic" ? `${mention(from)}, add your clinic details once (name, phone, email) and your post goes up. Tap below.`
      : `${mention(from)}, only clinics, suppliers and event organisers can post jobs. Tap below to confirm and your post goes up.`,
      { message_thread_id: thread, reply_markup: kb([[{ text: "🏥 Confirm & post", url: `https://t.me/${ctx.env.TG_BOT_USERNAME}?start=pr` }]]) });
    if (r.ok && r.result) await scheduleDelete(ctx, ctx.env.TG_GROUP_ID, r.result.message_id, 7200);
    return;
  }

  const missing = m.missing;
  const status = m.decision === "review" && missing.length === 0 ? "pending_review" : "draft";
  let l: { id: string; ref: string };
  try {
    l = await createListing(ctx, p.id, x, { source: "telegram", raw: text, status, missing });
  } catch (e) {
    await notifyPoster(ctx, p, thread, `${mention(from)}, ${esc((e as Error).message)}`);
    return;
  }
  if (status === "pending_review") {
    await notifyAdmins(ctx, l.ref, m.flags);
    await notifyPoster(ctx, p, thread, `${opts.viaDm ? "" : mention(from) + ", "}thanks! Your post <b>${l.ref}</b> is with our admin for a quick check.`);
    return;
  }
  if (missing.length === 0) {
    await publishListing(ctx, l.id);
    await notifyPoster(ctx, p, thread, `✅ ${opts.viaDm ? "" : mention(from) + ", "}your post is live as <b>${l.ref}</b>.${p.tg_started_bot ? "" : "\nTap below to get applicants by DM."}`,
      kb([[p.tg_started_bot ? { text: "📋 Manage", data: `my:${l.ref}` } : { text: "📩 Get applicants by DM", url: `https://t.me/${ctx.env.TG_BOT_USERNAME}?start=mg_${l.ref}` }]]));
    return;
  }
  // Missing details → 1-tap fix flow in DM
  if (p.tg_started_bot) {
    await askNextField(ctx, p, l.ref);
    if (!opts.viaDm) {
      const r = await ctx.tg.send(ctx.env.TG_GROUP_ID, `${mention(from)}, I sent you a DM to finish your post.`, { message_thread_id: thread });
      if (r.ok && r.result) await scheduleDelete(ctx, ctx.env.TG_GROUP_ID, r.result.message_id, 120);
    }
  } else {
    const r = await ctx.tg.send(ctx.env.TG_GROUP_ID,
      `${mention(from)}, your post needs ${missing.length === 1 ? "one more detail" : "a few more details"} (${missing.join(", ")}). Tap below to finish it in 10 seconds.`,
      { message_thread_id: thread, reply_markup: kb([[{ text: "✍️ Finish my post", url: `https://t.me/${ctx.env.TG_BOT_USERNAME}?start=fin_${l.ref}` }]]) });
    if (r.ok && r.result) await scheduleDelete(ctx, ctx.env.TG_GROUP_ID, r.result.message_id, 7200);   // 2 h: easy to miss in 10 min
  }
}

export async function notifyAdmins(ctx: Ctx, ref: string, flags: string[]) {
  const l = await cardRow(ctx, ref);
  if (!l) return;
  for (const id of ctx.env.TG_ADMIN_IDS) {
    await ctx.tg.send(id, `🟡 <b>Review needed</b> · flags: ${esc(flags.join(", ") || "-")}\n\n${renderCard(l)}`,
      { reply_markup: kb([[{ text: "✅ Approve", data: `adm:ok:${ref}` }, { text: "⛔ Reject", data: `adm:rej:${ref}` }]]) });
  }
}

/** Ask for the first missing field of a draft, with 1-tap buttons where possible. */
export async function askNextField(ctx: Ctx, p: Profile, ref: string) {
  const [l] = await ctx.sql`select id, missing_fields, status, poster_id from listings where ref = ${ref}`;
  if (!l || l.poster_id !== p.id) return;
  const chat = Number(p.tg_user_id);
  const missing: string[] = l.missing_fields;
  if (!missing.length) {
    if (l.status === "draft") {
      try {
        await publishListing(ctx, l.id);
        await ctx.tg.send(chat, `✅ Your post is live as <b>${ref}</b>. Applicants will come to you here.`,
          { reply_markup: kb([[{ text: "📋 Manage", data: `my:${ref}` }]]) });
      } catch (e) { await ctx.tg.send(chat, esc((e as Error).message)); }
    }
    await ctx.sql`delete from bot_state where tg_user_id = ${p.tg_user_id}`;
    return;
  }
  const f = missing[0];
  const preview = await cardRow(ctx, ref);
  const head = preview ? `Draft <b>${ref}</b>:\n\n${renderCard(preview)}\n\n` : "";
  let markup;
  if (f === "role") markup = kb([[{ text: "🩺 Doctor", data: `fx:${ref}:role:doctor` }], [{ text: "💉 Medical Assistant", data: `fx:${ref}:role:ma` }], [{ text: "🧑‍⚕️ Clinic Assistant", data: `fx:${ref}:role:ca` }]]);
  else if (f === "kind") markup = kb([[{ text: "Locum", data: `fx:${ref}:kind:locum_vacancy` }, { text: "Permanent / part-time", data: `fx:${ref}:kind:permanent` }],
    [{ text: "I am available for locum", data: `fx:${ref}:kind:available` }]]);
  else if (f === "state") {
    const st = await ctx.sql`select id, name from regions where level = 1 and country_code = 'MY' order by name`;
    const rows = [];
    for (let i = 0; i < st.length; i += 3) rows.push(st.slice(i, i + 3).map((s) => ({ text: s.name, data: `fx:${ref}:state:${s.id}` })));
    markup = kb(rows);
  } else {
    await ctx.sql`insert into bot_state (tg_user_id, step, data) values (${p.tg_user_id}, 'fix', ${ctx.sql.json({ ref, field: f })})
                  on conflict (tg_user_id) do update set step = 'fix', data = excluded.data, updated_at = now()`;
  }
  await ctx.tg.send(chat, `${head}${FIELD_PROMPT[f]}${f === "rate" ? `\n\n<i>${RATE_HINT}</i>` : ""}`, markup ? { reply_markup: markup } : {});
}

/** Apply a fix (button value or typed text) to a draft listing. Returns an error message for the user, if any. */
export async function applyFix(ctx: Ctx, p: Profile, ref: string, field: string, value: string): Promise<string | null> {
  const [l] = await ctx.sql`select id, missing_fields, poster_id from listings where ref = ${ref} and status = 'draft'`;
  if (!l || l.poster_id !== p.id) return "This draft is no longer available.";
  const now = ctx.now?.() ?? new Date();
  if (field === "role") await ctx.sql`update listings set role_needed = ${value}::role_needed where id = ${l.id}`;
  else if (field === "kind") {
    await ctx.sql`update listings set kind = ${value}::listing_kind where id = ${l.id}`;
    // D-50: a locum needs date(s); hiring may have none
    if (value === "locum_vacancy") await ctx.sql`update listings set missing_fields = array_append(missing_fields, 'date')
        where id = ${l.id} and not ('date' = any(missing_fields)) and not exists (select 1 from listing_slots where listing_id = ${l.id})`;
  }
  else if (field === "state") await ctx.sql`update listings set state_id = ${Number(value)} where id = ${l.id}`;
  else if (field === "clinic") await ctx.sql`update listings set clinic_name = ${value.slice(0, 60)} where id = ${l.id}`;
  else if (field === "rate") {
    const r = extractRate(/rm|%/i.test(value) ? value : "RM" + value);
    if (!r.rate_amount_sen && !r.rate_percent) return "I could not read a number. " + FIELD_PROMPT.rate;
    await ctx.sql`update listings set rate_amount_sen = ${r.rate_amount_sen ?? null}, rate_unit = ${r.rate_unit ?? null}::rate_unit,
                  rate_percent = ${r.rate_percent ?? null}, rate_note = coalesce(${r.rate_note ?? null}, rate_note) where id = ${l.id}`;
  } else if (field === "date") {
    const dates = extractDates(value, now);
    if (!dates.length) return "I could not read a date. " + FIELD_PROMPT.date;
    const t = extractTime(value);
    for (const d of dates) {
      await ctx.sql`insert into listing_slots (listing_id, slot_date, part, start_time, end_time)
                    values (${l.id}, ${d}, ${t.part}::day_part, ${t.start ?? null}, ${t.end ?? null}) on conflict do nothing`;
    }
  }
  await ctx.sql`update listings set missing_fields = array_remove(missing_fields, ${field}) where id = ${l.id}`;
  return null;
}

/** Non-intake group messages: keep topics clean (closed topics normally block this; this is the safety net). */
export async function guardGroupMessage(ctx: Ctx, msg: Msg) {
  if (ctx.env.INTAKE_DRY_RUN) return;
  const text: string = msg.text ?? msg.caption ?? "";
  const code = isSpamMessage(text);
  await ctx.tg.del(ctx.env.TG_GROUP_ID, msg.message_id);
  const p = await upsertTgProfile(ctx, msg.from);
  const red = prefilter(text).redacted;
  if (code === "R2") return await spamBan(ctx, p, "R2 (unsolicited message in a bot-only topic)", red);
  if (code && (await strike(ctx, p, code, red)) === "banned") return;
  if (p.tg_started_bot) {
    await ctx.tg.send(Number(p.tg_user_id), code ? R_REPLY[code] : "Please post locum jobs in ✍️ Post Locum Job Listings, hiring ads in 💼 Post Hiring Ads, your availability in 🙋 Available to Work, or send them to me here. Other topics are bot-only so members can browse easily.");
  } else if (!code) await nudgeInGroup(ctx, msg);
}

/** D-52: member who never opened the bot wrote in a bot-only topic → short reply in the same topic, deleted after 2 min. Max 1 per member per 24 h. */
async function nudgeInGroup(ctx: Ctx, msg: Msg) {
  const [ok] = await ctx.sql`insert into group_nudges (tg_user_id) values (${msg.from.id})
      on conflict (tg_user_id) do update set nudged_at = now() where group_nudges.nudged_at < now() - interval '24 hours' returning 1`;
  if (!ok) return;
  const name = esc(String(msg.from.first_name ?? "there").slice(0, 40));
  const r = await ctx.tg.send(ctx.env.TG_GROUP_ID, `👋 <a href="tg://user?id=${msg.from.id}">${name}</a>, this topic is read-only, so your message was removed. To post a job or get locum alerts by DM, start LocumJom (1 min):`, {
    ...(msg.message_thread_id ? { message_thread_id: msg.message_thread_id } : {}),
    reply_markup: kb([[{ text: "▶️ Start LocumJom", url: `https://t.me/${ctx.env.TG_BOT_USERNAME}?start=ob_nudge` }]]) });
  if (r.ok && r.result) await scheduleDelete(ctx, ctx.env.TG_GROUP_ID, r.result.message_id, 120);
}

export { extract, missingFields, STATE_NAMES };
