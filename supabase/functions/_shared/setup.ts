// Telegram setup for @malaysiaGP, runnable server-side (cron fn ?job=setup) so the bot token never leaves Supabase.
// Phases (cumulative, idempotent):
//   probe  read-only: bot identity, group id (from @username), admins, bot rights, forum/join-request flags
//   bot    + commands, menu button (Mini App), descriptions, webhook      (nothing visible in the group)
//   group  + topics create/rename/open/close, General closed+hidden, member permissions, pinned rules  (VISIBLE to members)
import type { Sql } from "./db.ts";
import type { Tg } from "./tg.ts";
import { directory, movedNotice, viewOnlyNotice, PINNED_RULES, TEMPLATES, FEEDBACK_PIN, SUPPORT_CAPTION, GROUP_TITLE } from "./copy.ts";

// D-29 (owner, 7 Dec 2026). open = members may post; aliases = legacy names to adopt instead of creating a duplicate.
export const TOPICS = [
  { key: "rules", name: "📌 Rules & How to Post", color: 16766590, closed: true, aliases: ["rules"] },
  { key: "intake", name: "✍️ Post Locum Job Listings", color: 9367192, closed: false, aliases: ["post locum job listings", "post your listing"] },
  { key: "doctor", name: "🩺 Find Doctor Locum Jobs", color: 7322096, closed: true, view: true, aliases: ["find doctor locum jobs", "doctor locum"] },
  { key: "ca", name: "💉 Find MA & Clinic Assistant Jobs", color: 13338331, closed: true, view: true, aliases: ["find ma & clinic assistant jobs"] },
  { key: "locums", name: "🙋 Available to Work (Promote Yourself)", color: 7322096, closed: false, aliases: ["available to work", "view locum listings"] },
  { key: "hiring_post", name: "💼 Post Hiring Ads", color: 16749490, closed: false, aliases: ["post hiring ads", "post hiring ads (medical)"] },
  { key: "hiring", name: "📋 View Hiring Listings", color: 16749490, closed: true, view: true, aliases: ["view hiring listings", "hiring ads"] },
  { key: "promos", name: "🛍 Suppliers New Catalog & Promos", color: 16478047, closed: false, aliases: ["suppliers new catalog & promos", "suppliers new catalog and promos"] },
  { key: "events", name: "📅 Medical Events", color: 16478047, closed: false, aliases: ["medical events", "upcoming medical events"] },
  // owner 8 Dec: closed to posts; members write privately via the bot button in the pin
  { key: "feedback", name: "💬 Feedback & Support", color: 9367192, closed: true, view: true, aliases: ["feedback", "feedback & support"] },
];
/** Legacy topics to close (merged elsewhere). */
// D-33 topic icons (open topics only; closed topics get none). First emoji Telegram offers as a topic icon wins.
export const ICONS: Record<string, string[]> = {
  intake: ["✍", "📝", "✏", "📣"], doctor: ["🩺", "🩺", "👨‍⚕", "💉", "🔎"], ca: ["🧑‍⚕", "👩‍⚕", "💉", "🩺", "🧪"],
  locums: ["🙋", "🙋‍♀", "👋", "⭐", "🔥"], hiring_post: ["💼", "📣", "📢", "📌"], hiring: ["📋", "🗂", "📁", "📊", "💼"],
  promos: ["🛍", "🛒", "🎁", "💰"], events: ["📅", "📆", "🎓", "🎉"], feedback: ["💬", "💡", "❤", "📢"],
};
const plain = (e: string) => e.replace(/\uFE0F/g, "");

export const CLOSE_LEGACY = [/medical courses/i];
export const norm = (n: string) => n.normalize("NFKD").replace(/[^\p{L}\p{N}&() ]/gu, "").replace(/\s+/g, " ").trim().toLowerCase();

const NEED = ["can_delete_messages", "can_restrict_members", "can_invite_users", "can_pin_messages", "can_manage_topics"];

export type Phase = "probe" | "bot" | "group";
export interface SetupOpts { phase: Phase; groupId?: number; groupUsername: string; webhookUrl: string; webhookSecret: string; webUrl: string;
  existingTopics?: Record<string, number>; closeTopics?: { id: number; to: string }[]; skip?: string[] }

// deno-lint-ignore no-explicit-any
type Any = any;
export async function runSetup(tg: Tg, sql: Sql, o: SetupOpts) {
  const log: string[] = [];
  const out: Any = { phase: o.phase, log, ok: false };
  const me = await tg.call<Any>("getMe");
  if (!me.ok) { log.push("✖ bad TG_BOT_TOKEN"); return out; }
  out.bot = { id: me.result.id, username: me.result.username, can_read_all_group_messages: me.result.can_read_all_group_messages };
  if (!me.result.can_read_all_group_messages) log.push("⚠ BotFather /setprivacy → Disable (bot cannot read posts otherwise)");
  const chatRef = o.groupId && o.groupId !== 0 ? o.groupId : `@${o.groupUsername}`;
  const chat = await tg.call<Any>("getChat", { chat_id: chatRef });
  if (!chat.ok) { log.push(`✖ cannot see group ${chatRef}: ${chat.description}`); return out; }
  const gid = Number(chat.result.id);
  out.group = { id: gid, title: chat.result.title, username: chat.result.username, is_forum: !!chat.result.is_forum, join_by_request: !!chat.result.join_by_request };
  const admins = await tg.call<Any[]>("getChatAdministrators", { chat_id: gid });
  out.admins = (admins.result ?? []).filter((a: Any) => !a.user.is_bot).map((a: Any) => ({ id: a.user.id, name: a.user.first_name, creator: a.status === "creator" }));
  const mem = await tg.call<Any>("getChatMember", { chat_id: gid, user_id: me.result.id });
  const r = mem.result ?? {};
  out.missing_rights = r.status === "administrator" ? NEED.filter((k) => !r[k]) : ["admin status", ...NEED];
  if (out.missing_rights.length) log.push(`⚠ make @${me.result.username} admin with: ${out.missing_rights.join(", ")}`);
  if (!out.group.is_forum) log.push("⚠ turn on Topics in the group");
  if (!out.group.join_by_request) log.push("⚠ turn on Approve new members");
  const wi = await tg.call<Any>("getWebhookInfo");
  out.webhook = wi.ok ? { url: wi.result.url, pending: wi.result.pending_update_count, last_error: wi.result.last_error_message ?? null,
    last_error_at: wi.result.last_error_date ? new Date(wi.result.last_error_date * 1000).toISOString() : null } : null;
  if (o.phase === "probe") { out.ok = true; return out; }

  // ── bot phase: invisible to the group
  const commands = [
    { command: "jobs", description: "🔎 Find jobs" }, { command: "alerts", description: "🔔 Job alerts" },
    { command: "post", description: "✍️ Post a job" }, { command: "my", description: "📋 My listings" },
    { command: "profile", description: "👤 My profile" }, { command: "event", description: "📅 Submit a medical event" }, { command: "report", description: "🚩 Report a problem" },
    { command: "privacy", description: "🔐 Privacy, export, delete" }, { command: "feedback", description: "💬 Feedback & support (private)" }, { command: "help", description: "Menu" },
  ];
  await tg.call("setMyCommands", { commands, scope: { type: "all_private_chats" } });
  await tg.call("setMyCommands", { commands: [], scope: { type: "all_group_chats" } });
  await tg.call("setChatMenuButton", { menu_button: { type: "web_app", text: "GP LocumJom", web_app: { url: o.webUrl } } });
  await tg.call("setMyDescription", { description: "GP LocumJom: free medical locum & jobs service for Malaysian GP clinics (@malaysiaGP). Find jobs near you, get alerts, post a job in one message. Dental jobs: Dental LocumJom @malaysiadental." });
  await tg.call("setMyShortDescription", { short_description: "GP LocumJom · Medical locums & jobs in Malaysia · @malaysiaGP" });
  log.push("✔ commands, menu button, descriptions");
  const w = await tg.call("setWebhook", { url: o.webhookUrl, secret_token: o.webhookSecret, max_connections: 20,
    allowed_updates: ["message", "edited_message", "callback_query", "chat_join_request", "my_chat_member"] });
  log.push(w.ok ? `✔ webhook → ${o.webhookUrl}` : `✖ setWebhook: ${w.description}`);
  if (o.phase === "bot") { out.ok = !!w.ok; return out; }

  // ── group phase: visible to members
  if (out.missing_rights.length || !out.group.is_forum) { log.push("✖ group phase skipped: fix the ⚠ items first"); return out; }
  const existing = new Map((await sql`select key, thread_id from tg_topics`).map((t) => [t.key as string, Number(t.thread_id)]));
  for (const [k, v] of Object.entries(o.existingTopics ?? {})) existing.set(k, v);
  // adopt legacy topics learnt from traffic (Bot API cannot list topics) instead of creating duplicates
  const seen = await sql`select thread_id, name from tg_topic_seen`;
  const taken = new Set(existing.values());
  for (const t of TOPICS) {
    if (existing.has(t.key)) continue;
    const hit = seen.find((x) => !taken.has(Number(x.thread_id)) && t.aliases.includes(norm(String(x.name))));
    if (hit) { existing.set(t.key, Number(hit.thread_id)); taken.add(Number(hit.thread_id)); log.push(`✔ adopted existing "${hit.name}" as ${t.name}`); }
  }
  // icon_custom_emoji_id per open topic from the stickers Telegram allows as topic icons ("" = no icon)
  const st = await tg.call<{ emoji?: string; custom_emoji_id?: string }[]>("getForumTopicIconStickers");
  const avail = new Map((st.result ?? []).map((x) => [plain(x.emoji ?? ""), x.custom_emoji_id ?? ""]));
  const used = new Set<string>();
  const iconFor = (t: { key: string; closed: boolean; view?: boolean }) => {
    if (t.closed && !t.view) return "";   // D-38: view-only topics are active → keep their icon
    for (const e of ICONS[t.key] ?? []) { const id = avail.get(plain(e)); if (id && !used.has(id)) { used.add(id); return id; } }
    return undefined;   // nothing suitable offered: leave the current icon alone
  };
  for (const t of TOPICS) {
    if (o.skip?.includes(t.key) && !existing.has(t.key)) { log.push(`· held back ${t.name} (skip)`); continue; }
    const icon = iconFor(t);
    let id = existing.get(t.key);
    if (!id) {
      const res = await tg.call<{ message_thread_id: number }>("createForumTopic", { chat_id: gid, name: t.name, icon_color: t.color, ...(icon ? { icon_custom_emoji_id: icon } : {}) });
      if (!res.ok) { log.push(`✖ createForumTopic ${t.name}: ${res.description}`); return out; }
      id = res.result!.message_thread_id; log.push(`✔ created ${t.name}`);
    } else {
      await tg.call("editForumTopic", { chat_id: gid, message_thread_id: id, name: t.name, ...(icon !== undefined ? { icon_custom_emoji_id: icon } : {}) });
      log.push(`✔ renamed ${t.name}${icon ? " + icon" : icon === "" ? " (no icon)" : ""}`);
    }
    await sql`insert into tg_topics values (${t.key}, ${gid}, ${id}, ${t.name})
              on conflict (key) do update set thread_id = excluded.thread_id, name = excluded.name, chat_id = excluded.chat_id`;
    await tg.call(t.closed ? "closeForumTopic" : "reopenForumTopic", { chat_id: gid, message_thread_id: id });
  }
  const ours = new Set((await sql`select thread_id from tg_topics`).map((t) => Number(t.thread_id)));
  const legacy: { id: number; to: string }[] = [];
  for (const x of seen) {
    if (ours.has(Number(x.thread_id)) || !CLOSE_LEGACY.some((r) => r.test(String(x.name)))) continue;
    await tg.call("closeForumTopic", { chat_id: gid, message_thread_id: Number(x.thread_id) });
    await tg.call("editForumTopic", { chat_id: gid, message_thread_id: Number(x.thread_id), icon_custom_emoji_id: "" });
    legacy.push({ id: Number(x.thread_id), to: "events" });
    log.push(`✔ closed legacy "${x.name}" (merged into 📅 Medical Events)`);
  }
  for (const c of o.closeTopics ?? []) { await tg.call("closeForumTopic", { chat_id: gid, message_thread_id: c.id }); await tg.call("editForumTopic", { chat_id: gid, message_thread_id: c.id, icon_custom_emoji_id: "" }); legacy.push(c); log.push(`✔ closed topic ${c.id} → ${c.to}`); }
  if (out.group.title !== GROUP_TITLE) {
    const t = await tg.call("setChatTitle", { chat_id: gid, title: GROUP_TITLE });
    log.push(t.ok ? `✔ group title → ${GROUP_TITLE}` : `✖ group title: ${t.description}`);
  }
  // D-31: General stays closed to members but VISIBLE, pinned with a directory (Telegram cannot hide other topics)
  await tg.call("closeGeneralForumTopic", { chat_id: gid });
  await tg.call("unhideGeneralForumTopic", { chat_id: gid });
  log.push("✔ General topic closed + visible (directory)");
  await tg.call("setChatPermissions", { chat_id: gid, use_independent_chat_permissions: true, permissions: {
    can_send_messages: true, can_send_audios: false, can_send_documents: false, can_send_photos: true, can_send_videos: false,
    can_send_video_notes: false, can_send_voice_notes: false, can_send_polls: false, can_send_other_messages: false,
    can_add_web_page_previews: false, can_change_info: false, can_invite_users: false, can_pin_messages: false, can_manage_topics: false } });
  log.push("✔ member permissions: text + photos only");
  const tid = async (k: string) => Number((await sql`select thread_id from tg_topics where key = ${k}`)[0].thread_id);
  // pins are idempotent: edit our earlier pinned message (app_kv pin:<key>) instead of pinning a new one
  // thread: topic id, "general" for General, or undefined = look up our topic by key
  const pin = async (k: string, text: string, thread?: number | "general", markup?: unknown) => {
    const extra = markup ? { reply_markup: markup } : {};
    const where = thread ?? await tid(k);
    const [prev] = await sql`select value from app_kv where key = ${"pin:" + k}`;
    if (!prev && where === "general") await tg.call("unpinAllGeneralForumTopicMessages", { chat_id: gid });
    else if (!prev && thread === undefined) await tg.call("unpinAllForumTopicMessages", { chat_id: gid, message_thread_id: where });   // our topics: clear pins from older setup runs
    if (prev) {
      const e = await tg.edit(gid, Number(prev.value.message_id), text, extra);
      if (e.ok || /not modified/i.test(e.description ?? "")) return;
      // only replace the pin when our old message is really gone; any other failure (rate limit…) → keep it, no duplicate pin
      if (!/not found|MESSAGE_ID_INVALID|can't be edited/i.test(e.description ?? "")) { log.push(`✖ pin ${k}: ${e.description}`); return; }
    }
    const m = await tg.send(gid, text, where === "general" ? extra : { message_thread_id: where, ...extra });
    if (!m.ok) { log.push(`✖ pin ${k}: ${m.description}`); return; }
    await tg.call("pinChatMessage", { chat_id: gid, message_id: m.result!.message_id, disable_notification: true });
    await sql`insert into app_kv values (${"pin:" + k}, ${sql.json({ message_id: m.result!.message_id })}) on conflict (key) do update set value = excluded.value`;
  };
  const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  await pin("rules", PINNED_RULES.replace("{web_url}", o.webUrl));
  const have = new Set((await sql`select key from tg_topics`).map((t) => t.key as string));
  const tpl = (t: { title: string; body: string }) => `${t.title}\n\n<pre>${esc(t.body)}</pre>`;
  // <pre> tap-to-copy differs per Telegram app → also a native copy button (copy_text, max 256 chars)
  const copyKb = (body: string) => ({ inline_keyboard: [[{ text: "📋 Copy template", copy_text: { text: body } }]] });
  for (const [k, t] of Object.entries(TEMPLATES)) if (have.has(k)) await pin(k, tpl(t), undefined, copyKb(t.body));
  // D-38: 🩺 / 🧑‍⚕️ / 📋 are view-only (closed to members, bot posts cards) → pin a signpost to the posting topic
  const ids = Object.fromEntries((await sql`select key, thread_id from tg_topics`).map((t) => [t.key, Number(t.thread_id)]));
  const botName = (out.bot as { username?: string } | undefined)?.username ?? "GPLocumJomBot";
  const nameOf = Object.fromEntries(TOPICS.map((t) => [t.key, t.name]));
  for (const [k, src] of [["doctor", "intake"], ["ca", "intake"], ["hiring", "hiring_post"]] as const)
    if (have.has(k) && ids[src]) await pin(k, viewOnlyNotice(`https://t.me/${o.groupUsername}/${ids[src]}`, nameOf[src], botName));
  if (have.has("feedback")) {
    // DuitNow QR first (photo pin, edited in place on re-runs), then the feedback button pin on top
    const fid = await tid("feedback");
    const [sp] = await sql`select value from app_kv where key = 'pin:support'`;
    const qr = `${o.webUrl.replace(/\/$/, "")}/duitnow.jpg`;
    let done = false;
    if (sp) {
      const e = await tg.call("editMessageCaption", { chat_id: gid, message_id: Number(sp.value.message_id), caption: SUPPORT_CAPTION, parse_mode: "HTML" });
      done = e.ok || /not modified/i.test(e.description ?? "");
    }
    if (!done) {
      if (!sp) await tg.call("unpinAllForumTopicMessages", { chat_id: gid, message_thread_id: fid });
      let m = await tg.call<{ message_id: number }>("sendPhoto", { chat_id: gid, message_thread_id: fid, photo: qr, caption: SUPPORT_CAPTION, parse_mode: "HTML" });
      if (!m.ok) {   // Telegram could not fetch the URL (new domain / TLS): upload the bundled bytes
        const { DUITNOW_JPG_B64 } = await import("./duitnow_qr.ts");   // bundled copy (Telegram/Supabase TLS to the web host can lag)
        const fd = new FormData();
        for (const [k, v] of Object.entries({ chat_id: gid, message_thread_id: fid, caption: SUPPORT_CAPTION, parse_mode: "HTML" })) fd.append(k, String(v));
        fd.append("photo", new Blob([Uint8Array.from(atob(DUITNOW_JPG_B64), (c) => c.charCodeAt(0))], { type: "image/jpeg" }), "duitnow.jpg");
        m = await tg.call<{ message_id: number }>("sendPhoto", fd);
      }
      if (m.ok) {
        await tg.call("pinChatMessage", { chat_id: gid, message_id: m.result!.message_id, disable_notification: true });
        await sql`insert into app_kv values ('pin:support', ${sql.json({ message_id: m.result!.message_id })}) on conflict (key) do update set value = excluded.value`;
      } else log.push(`✖ support QR: ${m.description}`);
    }
    const bot = (out.bot as { username?: string } | undefined)?.username ?? "GPLocumJomBot";
    await pin("feedback", FEEDBACK_PIN.replace("{bot}", bot), fid,
      { inline_keyboard: [[{ text: "💬 Send feedback privately", url: `https://t.me/${bot}?start=fb` }], [{ text: "🚩 Report a member", url: `https://t.me/${bot}?start=rep` }]] });
    log.push("✔ feedback + support pinned");
  }
  log.push("✔ rules + how-to pinned");
  const topicIds = Object.fromEntries((await sql`select key, thread_id from tg_topics`).map((t) => [t.key, Number(t.thread_id)]));
  const link = (k: string) => `https://t.me/${o.groupUsername}/${topicIds[k]}`;
  await pin("general", directory(link, (out.bot as { username?: string } | undefined)?.username ?? "GPLocumJomBot"), "general");
  const label = Object.fromEntries(TOPICS.map((t) => [t.key, t.name]));
  for (const c of legacy) if (topicIds[c.to]) await pin(`legacy:${c.id}`, movedNotice(link(c.to), label[c.to]), c.id);
  log.push(`✔ General directory pinned${legacy.length ? ` · moved notice in ${legacy.length} closed topic(s)` : ""}`);
  out.ok = true;
  return out;
}
