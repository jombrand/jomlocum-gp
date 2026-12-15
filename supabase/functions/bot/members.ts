// D-34 member management (admins, bot DM). Targets: numeric Telegram id, @username (known to the bot) or a reply-forwarded user.
//   /member <who>          profile, roles, verification, strikes, listings, join history
//   /ban <who> [reason]    remove from group + block rejoin (banned_tg_users) + profile banned_at
//   /unban <who>           lift ban (can request to join again)
//   /mute <who> [hours]    read-only in the group (default 24 h) · /unmute <who>
//   /joins                 open join requests with ✅ / ⛔ buttons
// Every action is written to audit_log. Bans are reversible (/unban); nothing deletes member data.
import { esc } from "../_shared/card.ts";
import { kb } from "../_shared/tg.ts";
import { type Ctx, audit } from "../_shared/service.ts";

async function resolve(ctx: Ctx, who: string): Promise<{ tg: number; profileId?: string; name: string } | null> {
  const w = who.trim().replace(/^@/, "");
  if (!w) return null;
  const [p] = /^\d{1,15}$/.test(w)
    ? await ctx.sql`select id, tg_user_id, display_name from profiles where tg_user_id = ${w}`
    : await ctx.sql`select id, tg_user_id, display_name from profiles where lower(tg_username) = lower(${w})`;
  if (p) return { tg: Number(p.tg_user_id), profileId: p.id, name: p.display_name ?? w };
  return /^\d{1,15}$/.test(w) ? { tg: Number(w), name: w } : null;
}

export const MEMBER_CMDS = ["/member", "/ban", "/unban", "/mute", "/unmute", "/joins"];

export async function memberCommand(ctx: Ctx, adminId: number, cmd: string, arg: string) {
  const gid = ctx.env.TG_GROUP_ID;
  const say = (t: string, extra: Record<string, unknown> = {}) => ctx.tg.send(adminId, t, extra);
  if (cmd === "/joins") return await listJoins(ctx, adminId);
  const [whoRaw, ...rest] = arg.trim().split(/\s+/);
  const t = await resolve(ctx, whoRaw ?? "");
  if (!t) return void await say(`Usage: ${cmd} <telegram id or @username>${cmd === "/ban" ? " [reason]" : cmd === "/mute" ? " [hours]" : ""}`);
  if (ctx.env.TG_ADMIN_IDS.includes(t.tg)) return void await say("That is an admin.");

  if (cmd === "/member") {
    const [p] = t.profileId ? await ctx.sql`select p.*, (select array_agg(role || coalesce(' ' || years_experience || 'y', '')) from profile_roles where profile_id = p.id) roles,
        (select count(*) from risk_flags where subject_profile_id = p.id)::int reports_against, (select count(*) from listings where poster_id = p.id)::int listings, (select count(*) from applications where applicant_id = p.id)::int applications
        from profiles p where p.id = ${t.profileId}` : [];
    const joins = await ctx.sql`select status, created_at, reasons from join_requests where tg_user_id = ${t.tg} order by created_at desc limit 3`;
    const [ban] = await ctx.sql`select reason, created_at banned_at from banned_tg_users where tg_user_id = ${t.tg}`;
    const lines = [`<b>👤 ${esc(t.name)}</b> · <code>${t.tg}</code>`];
    if (p) lines.push(`Roles: ${esc((p.roles ?? [p.role]).filter(Boolean).join(", ") || "—")}`,
      `Strikes: ${p.strikes} · Reports against: ${p.reports_against} · Listings: ${p.listings} · Applications: ${p.applications}`, `Started bot: ${p.tg_started_bot ? "yes" : "no"} · Onboarded: ${p.onboarded_at ? "yes" : "no"}`);
    else lines.push("Not known to the bot yet (never posted or opened the bot).");
    if (ban) lines.push(`⛔ Banned ${new Date(ban.banned_at).toISOString().slice(0, 10)}: ${esc(ban.reason ?? "")}`);
    for (const j of joins) lines.push(`Join ${new Date(j.created_at).toISOString().slice(0, 10)}: ${j.status} (${esc((j.reasons ?? []).join(", "))})`);
    return void await say(lines.join("\n"), { reply_markup: kb([[{ text: ban ? "✅ Unban" : "⛔ Ban", data: `adm:${ban ? "uub" : "ub"}:${t.tg}` },
      { text: "🔇 Mute 24 h", data: `adm:um:${t.tg}` }]]) });
  }
  if (cmd === "/ban") return void await say(await ban(ctx, adminId, t.tg, rest.join(" ") || "admin"));
  if (cmd === "/unban") return void await say(await unban(ctx, adminId, t.tg));
  if (cmd === "/mute") return void await say(await mute(ctx, adminId, t.tg, Math.min(720, Math.max(1, Number(rest[0]) || 24))));
  if (cmd === "/unmute") {
    const r = await ctx.tg.call("restrictChatMember", { chat_id: gid, user_id: t.tg, use_independent_chat_permissions: true,
      permissions: { can_send_messages: true, can_send_photos: true } });
    await audit(ctx, `admin:${adminId}`, "unmute", "tg_user", String(t.tg));
    return void await say(r.ok ? `🔊 ${esc(t.name)} can post again.` : `Could not unmute: ${esc(r.description ?? "")}`);
  }
}

/** Ban = remove from the group + block rejoin (banned_tg_users) + block the bot (profiles.banned_at). revoke = also delete all their messages in the group. */
export async function banUser(ctx: Ctx, actor: string, tg: number, reason: string, revoke = false) {
  const r = await ctx.tg.call("banChatMember", { chat_id: ctx.env.TG_GROUP_ID, user_id: tg, revoke_messages: revoke });
  await ctx.sql`insert into banned_tg_users values (${tg}, ${reason}, now()) on conflict (tg_user_id) do update set reason = excluded.reason`;
  await ctx.sql`update profiles set banned_at = now(), strike_review_at = null where tg_user_id = ${tg}`;
  await ctx.sql`update join_requests set status = 'declined', decided_at = now() where tg_user_id = ${tg} and status in ('pending', 'challenged')`;
  await audit(ctx, actor, "ban", "tg_user", String(tg), { reason, revoke });
  return r;
}

export async function ban(ctx: Ctx, adminId: number, tg: number, reason: string, revoke = false): Promise<string> {
  const r = await banUser(ctx, `admin:${adminId}`, tg, reason, revoke);
  return r.ok ? `⛔ Banned <code>${tg}</code> (${esc(reason)})${revoke ? ", all messages removed" : ""}. Undo: /unban ${tg}` : `Saved the ban, but Telegram said: ${esc(r.description ?? "")}`;
}

const CODE_LABEL: Record<string, string> = { R2: "spam / promotion", R4: "patient or IC details", R9: "abusive language" };
const label = (r: string) => r.replace(/\bR(2|4|9)\b/g, (c) => `${c} ${CODE_LABEL[c]}`);
const day = (d: Date | string) => new Date(d).toISOString().slice(0, 10);

/** D-57 (owner 13 Dec): the facts admins see on every auto-ban and strike review: why, strike history, the messages that caused it (redacted). */
export async function banSummary(ctx: Ctx, tg: number, trigger?: { reason: string; snippet?: string }): Promise<string[]> {
  const [p] = await ctx.sql`select id, strikes from profiles where tg_user_id = ${tg}`;
  const strikes = p ? await ctx.sql`select data, created_at from audit_log where entity = 'profile' and entity_id = ${p.id} and action = 'strike' order by created_at desc limit 5` : [];
  const posts = await ctx.sql`select redacted_text, rejection_code, created_at from moderation_log
      where tg_user_id = ${tg} and decision = 'reject' and redacted_text is not null order by created_at desc limit 3`;
  const out: string[] = [];
  if (trigger) {
    out.push(`<b>Why:</b> ${esc(label(trigger.reason))}`);
    if (trigger.snippet) out.push(`<b>Message that triggered it:</b>\n<i>“${esc(trigger.snippet.slice(0, 300))}”</i>`);
  }
  if (strikes.length) {
    out.push(`<b>Strike history</b> (${p?.strikes ?? strikes.length}):`);
    for (const s of [...strikes].reverse()) out.push(`• ${day(s.created_at)} · ${esc(label(String((s.data as { reason?: string } | null)?.reason ?? "?")))}`);
  }
  const prior = posts.filter((m) => !trigger?.snippet || String(m.redacted_text) !== trigger.snippet);
  if (prior.length) {
    out.push(`<b>Earlier rejected posts</b> (redacted):`);
    for (const m of prior) out.push(`• ${day(m.created_at)} · ${m.rejection_code ?? "?"} · <i>“${esc(String(m.redacted_text).slice(0, 160))}”</i>`);
  }
  return out;
}

/** D-57: spam / unsolicited message or a breach on the final chance → ban + block + remove all messages at once; admins get the summary with Unban. */
export async function autoBan(ctx: Ctx, tg: number, name: string, reason: string, snippet?: string) {
  const facts = await banSummary(ctx, tg, { reason, snippet });   // read before banning (strike state is kept anyway)
  await banUser(ctx, "system", tg, reason, true);
  const text = [`🚫 <b>Auto-banned</b> · ${esc(name)} · <code>${tg}</code>`, "Banned, blocked from rejoining and the bot, all their group messages removed.", "", ...facts].join("\n");
  for (const a of ctx.env.TG_ADMIN_IDS) await ctx.tg.send(a, text, { reply_markup: kb([[{ text: "✅ Unban", data: `adm:uub:${tg}` }]]) });
}

/** D-57: a member reached 3 strikes → one admin DM (once) with the facts and the decision: Ban or Extend 1 final chance. */
export async function requestStrikeReview(ctx: Ctx, p: { tg_user_id: number | string | null; display_name?: string | null; tg_username?: string | null }, strikes: number, trigger?: { reason: string; snippet?: string }) {
  const tg = Number(p.tg_user_id);
  const lines = [`⚠️ <b>3 strikes: your decision</b>`, `${esc(p.display_name ?? "Member")}${p.tg_username ? ` @${esc(p.tg_username)}` : ""} · <code>${tg}</code> · strikes: ${strikes}`, "",
    ...(await banSummary(ctx, tg, trigger)), "",
    "<b>Ban</b>: ban, block, remove all their messages now.\n<b>Extend</b>: one final chance, no message to the member. Any further breach = automatic ban."];
  for (const a of ctx.env.TG_ADMIN_IDS)
    await ctx.tg.send(a, lines.join("\n"), { reply_markup: kb([[{ text: "⛔ Ban", data: `adm:sb:${tg}` }, { text: "➕ Extend 1 more strike", data: `adm:sx:${tg}` }]]) });
}

export async function unban(ctx: Ctx, adminId: number, tg: number): Promise<string> {
  await ctx.tg.call("unbanChatMember", { chat_id: ctx.env.TG_GROUP_ID, user_id: tg, only_if_banned: true });
  await ctx.sql`delete from banned_tg_users where tg_user_id = ${tg}`;
  await ctx.sql`update profiles set banned_at = null, strikes = 0, final_chance = false, strike_review_at = null where tg_user_id = ${tg}`;
  await audit(ctx, `admin:${adminId}`, "unban", "tg_user", String(tg));
  return `✅ Unbanned <code>${tg}</code>. They can request to join again.`;
}

export async function mute(ctx: Ctx, adminId: number, tg: number, hours: number): Promise<string> {
  const r = await ctx.tg.call("restrictChatMember", { chat_id: ctx.env.TG_GROUP_ID, user_id: tg, use_independent_chat_permissions: true,
    until_date: Math.floor(Date.now() / 1000) + hours * 3600, permissions: { can_send_messages: false } });
  await audit(ctx, `admin:${adminId}`, "mute", "tg_user", String(tg), { hours });
  return r.ok ? `🔇 Muted <code>${tg}</code> for ${hours} h.` : `Could not mute: ${esc(r.description ?? "")}`;
}

async function listJoins(ctx: Ctx, adminId: number) {
  const js = await ctx.sql`select id, tg_user_id, status, score, reasons, answer, created_at from join_requests
      where status in ('pending', 'challenged') order by created_at limit 20`;
  if (!js.length) return void await ctx.tg.send(adminId, "No open join requests. (Requests sent before the bot was set up are not visible to bots; see RUNBOOK → join backlog.)");
  for (const j of js) {
    await ctx.tg.send(adminId, `🚪 Join request · <code>${j.tg_user_id}</code> · ${j.status}${j.answer ? ` · says: ${esc(j.answer)}` : ""}\nScore ${j.score} · ${esc((j.reasons ?? []).join(", ") || "clean")}`,
      { reply_markup: kb([[{ text: "✅ Approve", data: `adm:jok:${j.id}` }, { text: "⛔ Decline", data: `adm:jno:${j.id}` }, { text: "🚫 Ban", data: `adm:jban:${j.id}` }]]) });
  }
}

/** adm:<action>:<id> callbacks for member management. Returns the text to put on the admin's message, or null if not ours. */
export async function memberCallback(ctx: Ctx, adminId: number, action: string, id: string): Promise<string | null> {
  if (action === "ub") return await ban(ctx, adminId, Number(id), "admin");
  if (action === "uub") return await unban(ctx, adminId, Number(id));
  if (action === "um") return await mute(ctx, adminId, Number(id), 24);
  if (action === "sb" || action === "sx") {   // D-57 strike review decision
    const tg = Number(id);
    const [p] = await ctx.sql`select id, strike_review_at, banned_at from profiles where tg_user_id = ${tg}`;
    if (!p || p.banned_at || !p.strike_review_at) return "Already decided.";
    if (action === "sb") return await ban(ctx, adminId, tg, "3 strikes (admin decision)", true);
    await ctx.sql`update profiles set final_chance = true, strike_review_at = null where id = ${p.id}`;
    await audit(ctx, `admin:${adminId}`, "strike_extend", "tg_user", String(tg));
    return `➕ Extended: <code>${tg}</code> has 1 final chance. The next breach bans automatically. (Undo: /ban ${tg})`;
  }
  if (!["jok", "jno", "jban"].includes(action)) return null;
  const [j] = await ctx.sql`select * from join_requests where id = ${id}`;
  if (!j || !["pending", "challenged"].includes(j.status)) return "Already decided.";
  const tg = Number(j.tg_user_id);
  if (action === "jban") return await ban(ctx, adminId, tg, "join request");
  const ok = action === "jok";
  const r = await ctx.tg.call(ok ? "approveChatJoinRequest" : "declineChatJoinRequest", { chat_id: Number(j.chat_id), user_id: tg });
  await ctx.sql`update join_requests set status = ${ok ? "approved" : "declined"}, decided_at = now(), reasons = array_append(reasons, ${"admin:" + (ok ? "approve" : "decline")}) where id = ${id}`;
  await audit(ctx, `admin:${adminId}`, ok ? "approve" : "decline", "join_request", String(id));
  return r.ok ? `${ok ? "✅ Approved" : "⛔ Declined"} <code>${tg}</code>` : `Telegram: ${esc(r.description ?? "")} (request may have expired)`;
}

/** Tick: a join request left unanswered for 24 h (no role pick / captcha) is declined; the person may simply ask again. */
export async function expireJoins(ctx: Ctx): Promise<number> {
  if (ctx.env.JOIN_DRY_RUN) {   // dry run: logged requests just age out, Telegram untouched
    await ctx.sql`update join_requests set status = 'expired', decided_at = now() where status = 'pending' and created_at < now() - interval '24 hours'`;
    return 0;
  }
  const clean = await ctx.sql`update join_requests set status = 'approved', decided_at = now(), reasons = array_append(reasons, 'auto_clean')
      where status = 'challenged' and score < 15 returning chat_id, tg_user_id`;
  for (const c of clean) await ctx.tg.call("approveChatJoinRequest", { chat_id: Number(c.chat_id), user_id: Number(c.tg_user_id) });
  const stale = await ctx.sql`update join_requests set status = 'declined', decided_at = now(), reasons = array_append(reasons, 'no_answer_24h')
      where status = 'challenged' and created_at < now() - interval '24 hours' returning chat_id, tg_user_id`;
  for (const s of stale) await ctx.tg.call("declineChatJoinRequest", { chat_id: Number(s.chat_id), user_id: Number(s.tg_user_id) });
  return stale.length;
}
