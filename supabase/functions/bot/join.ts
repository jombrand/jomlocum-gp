// Join-request gate: group uses "Approve new members". Spam/bots declined; clean profiles approved at once; the rest pick a role (= human check) → approved. (D-42)
import { captcha, JOIN_ROLES, screenJoin } from "../_shared/screen.ts";
import { kb } from "../_shared/tg.ts";
import { type Ctx, upsertTgProfile } from "../_shared/service.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

export async function onJoinRequest(ctx: Ctx, req: Any) {
  const u = req.from;
  const [banned] = await ctx.sql`select 1 from banned_tg_users where tg_user_id = ${u.id}`;
  const s = screenJoin({ user: u, bio: req.bio, banned: !!banned });
  if (ctx.env.JOIN_DRY_RUN) {   // dry run: log the verdict only; never approve/decline/DM real joiners
    await ctx.sql`insert into join_requests (chat_id, tg_user_id, user_chat_id, status, score, reasons)
        values (${req.chat.id}, ${u.id}, ${req.user_chat_id ?? null}, 'pending'::join_status, ${s.score}, ${[...s.reasons, "dry_run:" + s.verdict]})`;
    return;
  }
  const [jr] = await ctx.sql`insert into join_requests (chat_id, tg_user_id, user_chat_id, status, score, reasons)
      values (${req.chat.id}, ${u.id}, ${req.user_chat_id ?? null}, ${s.verdict === "decline" ? "declined" : "challenged"}::join_status, ${s.score}, ${s.reasons})
      returning id`;
  if (s.verdict === "decline") {
    await ctx.tg.call("declineChatJoinRequest", { chat_id: req.chat.id, user_id: u.id });
    return;
  }
  // live data 7–8 Dec: 6 of 10 requesters never opened the bot DM → clean profiles are approved at once (spam still hits 3 strikes)
  if (s.score < 15) return await approveJoin(ctx, Number(req.chat.id), u, jr.id, req.user_chat_id ?? u.id);
  const rows = JOIN_ROLES.map((r) => [{ text: r.label, data: `j:r:${jr.id}:${r.key}` }]);
  await ctx.tg.send(req.user_chat_id ?? u.id,
    `Hi ${u.first_name ?? ""}! Thanks for your request to join <b>GP LocumJom</b>.\n\nThis group is for the Malaysian medical community. Which best describes you?`,
    { reply_markup: kb(rows) });
}

const WELCOME_JOIN = "✅ Welcome to <b>GP LocumJom</b>!\n\n• Jobs: 🩺 Doctor · 💉 MA &amp; Clinic Assistant · 📋 Hiring topics (view + ✋ Apply)\n• Post a job: ✍️ Post Locum Job Listings or 💼 Post Hiring Ads\n• Get matching jobs by DM: tap Start below.\n\n🦷 Dental jobs? Join <b>Dental LocumJom</b>: @malaysiadental";

async function approveJoin(ctx: Ctx, chatId: number, u: Any, jrId: string | number, dm: number, editId?: number) {
  await ctx.tg.call("approveChatJoinRequest", { chat_id: chatId, user_id: u.id });
  await ctx.sql`update join_requests set status = 'approved', decided_at = now() where id = ${jrId}`;
  await upsertTgProfile(ctx, u);
  const markup = kb([[{ text: "🔔 Start: job alerts & posting", url: `https://t.me/${ctx.env.TG_BOT_USERNAME}?start=onb` }]]);
  if (editId) await ctx.tg.edit(dm, editId, WELCOME_JOIN, { reply_markup: markup });
  else await ctx.tg.send(dm, WELCOME_JOIN, { reply_markup: markup });
}

export async function onJoinCallback(ctx: Ctx, cq: Any, parts: string[]) {
  const [, kind, jrId, val] = parts;
  const [jr] = await ctx.sql`select * from join_requests where id = ${jrId} and tg_user_id = ${cq.from.id}`;
  const chat = cq.message.chat.id;
  if (!jr || !["pending", "challenged"].includes(jr.status)) {
    await ctx.tg.answer(cq.id, "This request has expired. Please request to join again.");
    return;
  }
  if (kind === "r") {
    if (val === "other") {   // legacy button (removed 13 Dec, D-57): still honoured on DMs sent earlier
      await ctx.sql`update join_requests set status = 'declined', answer = 'other', decided_at = now() where id = ${jrId}`;
      await ctx.tg.call("declineChatJoinRequest", { chat_id: Number(jr.chat_id), user_id: cq.from.id });
      await ctx.tg.edit(chat, cq.message.message_id, `This group is only for the medical community. You can still browse jobs here: ${ctx.env.WEB_URL}`);
      return;
    }
    await ctx.sql`update join_requests set answer = ${val} where id = ${jrId}`;
    await approveJoin(ctx, Number(jr.chat_id), cq.from, jrId, chat, cq.message.message_id);   // role pick = the human check
    return;
  }
  if (kind === "c") {
    const c = captcha(Number(jrId) * 7919 + 13);
    if (Number(val) !== c.answerIndex) {
      await ctx.sql`update join_requests set status = 'declined', decided_at = now(), reasons = array_append(reasons, 'captcha_fail') where id = ${jrId}`;
      await ctx.tg.call("declineChatJoinRequest", { chat_id: Number(jr.chat_id), user_id: cq.from.id });
      await ctx.tg.edit(chat, cq.message.message_id, "Sorry, that was not correct. You may request to join again.");
      return;
    }
    await ctx.tg.call("approveChatJoinRequest", { chat_id: Number(jr.chat_id), user_id: cq.from.id });
    await ctx.sql`update join_requests set status = 'approved', decided_at = now() where id = ${jrId}`;
    await upsertTgProfile(ctx, cq.from);
    await ctx.tg.edit(chat, cq.message.message_id,
      "✅ Welcome to GP LocumJom!\n\nGet matching jobs by DM, post jobs in one message and track applicants: tap Start below.",
      { reply_markup: kb([[{ text: "🔔 Start: job alerts & posting", url: `https://t.me/${ctx.env.TG_BOT_USERNAME}?start=onb` }]]) });
  }
}
