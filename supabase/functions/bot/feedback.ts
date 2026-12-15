// Owner 8 Dec: 💬 Feedback & Support. Members never DM admins: they write to the bot, the bot relays to admins,
// admins answer through the bot. Each conversation is private (sender ↔ admins). Works before onboarding too
// (someone stuck at sign-up must be able to report it); the notice says what happens to the message (PDPA s.7).
import { esc } from "../_shared/card.ts";
import { kb } from "../_shared/tg.ts";
import { type Ctx, type Profile } from "../_shared/service.ts";
import { FEEDBACK_ASK } from "../_shared/copy.ts";
import { deliverReportDm } from "./reports.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

export async function startFeedback(ctx: Ctx, p: Profile) {
  const tgId = Number(p.tg_user_id);
  await ctx.sql`insert into bot_state (tg_user_id, step, data) values (${tgId}, 'feedback', '{}'::jsonb)
                on conflict (tg_user_id) do update set step = 'feedback', data = '{}'::jsonb, updated_at = now()`;
  await ctx.tg.send(tgId, FEEDBACK_ASK, { reply_markup: kb([[{ text: "✖ Cancel", data: "fb:cancel" }]]) });
}

/** Member's message while in the feedback step (text, photo with caption, or a file). */
export async function onFeedbackMessage(ctx: Ctx, p: Profile, msg: Any) {
  const tgId = Number(p.tg_user_id);
  const text: string = (msg.text ?? msg.caption ?? "").slice(0, 4000);
  const photo: string | null = msg.photo?.length ? msg.photo[msg.photo.length - 1].file_id : msg.document?.file_id ?? null;
  if (!text.trim() && !photo) return void await ctx.tg.send(tgId, "Please type your message (a screenshot is welcome too).");
  const [f] = await ctx.sql`insert into feedback (profile_id, tg_user_id, text, photo_file_id) values (${p.id}, ${tgId}, ${text || null}, ${photo}) returning id, ref`;
  await ctx.sql`delete from bot_state where tg_user_id = ${tgId}`;
  const ok = await deliverFeedback(ctx, f.id);
  await ctx.tg.send(tgId, `✅ Sent privately to the admins (ref <b>${f.ref}</b>). Only you and the admins can see it.\nWe'll reply here${ok ? "" : " as soon as an admin is available"}. Thank you!`);
}

/** DM every admin; true if at least one received it (admin watch retries undelivered ones). */
export async function deliverFeedback(ctx: Ctx, id: string): Promise<boolean> {
  const [f] = await ctx.sql`select f.*, p.display_name, p.role, p.tg_username from feedback f left join profiles p on p.id = f.profile_id where f.id = ${id}`;
  if (!f) return false;
  if (f.kind === "report") return await deliverReportDm(ctx, id);   // D-58: reports get their own admin DM (due-diligence buttons)
  const head = `💬 <b>Feedback ${f.ref}</b>\nFrom: <a href="tg://user?id=${f.tg_user_id}">${esc(f.display_name ?? "member")}</a>${f.tg_username ? ` (@${esc(f.tg_username)})` : ""}${f.role ? ` · ${esc(f.role)}` : ""}\n\n`;
  const markup = kb([[{ text: "↩️ Reply", data: `adm:fbr:${f.id}` }, { text: "✅ Close", data: `adm:fbc:${f.id}` }]]);
  let ok = false;
  for (const a of ctx.env.TG_ADMIN_IDS) {
    const r = f.photo_file_id
      ? await ctx.tg.call("sendPhoto", { chat_id: a, photo: f.photo_file_id, caption: (head + esc(f.text ?? "")).slice(0, 1024), parse_mode: "HTML", reply_markup: markup })
        .then((x) => x.ok ? x : ctx.tg.call("sendDocument", { chat_id: a, document: f.photo_file_id, caption: (head + esc(f.text ?? "")).slice(0, 1024), parse_mode: "HTML", reply_markup: markup }))
      : await ctx.tg.send(a, head + esc(f.text ?? ""), { reply_markup: markup });
    ok = r.ok || ok;
  }
  if (ok) await ctx.sql`update feedback set delivered_at = now() where id = ${id}`;
  return ok;
}

/** Admin buttons: adm:fbr:<id> (reply) · adm:fbc:<id> (close). Returns true if handled. */
export async function onFeedbackAdmin(ctx: Ctx, adminTgId: number, action: string, id: string): Promise<boolean> {
  if (action !== "fbr" && action !== "fbc") return false;
  const [f] = await ctx.sql`select ref, tg_user_id, status from feedback where id = ${id}`;
  if (!f) { await ctx.tg.send(adminTgId, "This feedback no longer exists (the member deleted their account)."); return true; }
  if (action === "fbc") {
    await ctx.sql`update feedback set status = 'closed' where id = ${id}`;
    await ctx.tg.send(adminTgId, `✅ ${f.ref} closed.`);
    return true;
  }
  await ctx.sql`insert into bot_state (tg_user_id, step, data) values (${adminTgId}, 'fb_reply', ${ctx.sql.json({ id })})
                on conflict (tg_user_id) do update set step = 'fb_reply', data = excluded.data, updated_at = now()`;
  await ctx.tg.send(adminTgId, `↩️ Type your reply to <b>${f.ref}</b>. It goes only to that member, from the LocumJom bot (your account stays private). /cancel to stop.`);
  return true;
}

/** Admin's typed reply while in the fb_reply step. */
export async function onAdminReply(ctx: Ctx, adminTgId: number, id: string, text: string) {
  const [f] = await ctx.sql`select ref, tg_user_id from feedback where id = ${id}`;
  await ctx.sql`delete from bot_state where tg_user_id = ${adminTgId}`;
  if (!f) return void await ctx.tg.send(adminTgId, "This feedback no longer exists.");
  const r = await ctx.tg.send(Number(f.tg_user_id), `💬 <b>Reply from LocumJom admin</b> · ${f.ref}\n\n${esc(text)}`,
    { reply_markup: kb([[{ text: "💬 Write back", data: "fb:new" }]]) });
  if (r.ok) await ctx.sql`update feedback set status = 'replied', replied_at = now() where id = ${id}`;
  await ctx.tg.send(adminTgId, r.ok ? `✅ Reply sent to ${f.ref}.` : `✖ Could not deliver (the member blocked the bot): ${esc(r.description ?? "")}`);
}
