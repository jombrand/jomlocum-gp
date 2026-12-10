// Group setup (D-31): General visible + directory pinned, legacy topic closed with a moved notice. Real PG + fake Telegram.
import { assert, assertEquals } from "jsr:@std/assert@1";
import postgres from "npm:postgres@3.4.5";
import { Tg } from "../_shared/tg.ts";
import { runSetup } from "../_shared/setup.ts";

const DB = Deno.env.get("TEST_DB_URL");
const GID = -1009;

Deno.test({ name: "setup group phase: General directory + legacy moved notice, idempotent", ignore: !DB, sanitizeResources: false, sanitizeOps: false }, async () => {
  const sql = postgres(DB!, { prepare: false, max: 2, onnotice: () => {} });
  await sql`delete from tg_topics`; await sql`delete from app_kv where key like 'pin:%'`; await sql`delete from tg_topic_seen`;
  await sql`insert into tg_topic_seen (thread_id, name) values (444, 'Locum & Vacancies'), (486, 'Medical Courses & Events')`;
  const calls: { method: string; body: any }[] = [];
  let mid = 100, tid = 900, flood = false;
  const f = (async (url: string, init: RequestInit) => {
    const method = String(url).split("/").pop()!;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    calls.push({ method, body });
    if (flood && method === "editMessageText")
      return new Response(JSON.stringify({ ok: false, error_code: 429, description: "Too Many Requests: retry after 0", parameters: { retry_after: 0 } }));
    const R: Record<string, unknown> = {
      getMe: { id: 7, username: "GPLocumJomBot", can_read_all_group_messages: true },
      getChat: { id: GID, title: "MDL", username: "malaysiaGP", is_forum: true, join_by_request: true },
      getChatAdministrators: [], getWebhookInfo: { url: "", pending_update_count: 0 },
      getChatMember: { status: "administrator", can_delete_messages: true, can_restrict_members: true, can_invite_users: true, can_pin_messages: true, can_manage_topics: true },
      createForumTopic: { message_thread_id: ++tid }, sendMessage: { message_id: ++mid },
      getForumTopicIconStickers: [{ emoji: "📝", custom_emoji_id: "e1" }, { emoji: "💼", custom_emoji_id: "e2" }, { emoji: "📅", custom_emoji_id: "e3" }, { emoji: "🛍️", custom_emoji_id: "e4" }],
    };
    return new Response(JSON.stringify({ ok: true, result: R[method] ?? true }));
  }) as typeof fetch;
  const opts = { phase: "group" as const, groupId: GID, groupUsername: "malaysiaGP", webhookUrl: "https://x/bot", webhookSecret: "s", webUrl: "https://app" };
  const out = await runSetup(new Tg("1:T", f, 0), sql as never, opts);
  assert(out.ok, out.log.join("\n"));
  assert(calls.some((c) => c.method === "unhideGeneralForumTopic"));
  assert(calls.some((c) => c.method === "setChatTitle" && c.body.title === "GP LocumJom"), "group title set to product name");
  assert(!calls.some((c) => c.method === "hideGeneralForumTopic"));
  const dir = calls.find((c) => c.method === "sendMessage" && /Where to go/.test(c.body.text));
  assert(dir && dir.body.message_thread_id === undefined, "directory goes to General");
  assert(!dir.body.text.includes("Locum & Vacancies") && !dir.body.text.includes("/444"), "📰 feed dropped (owner, 7 Dec)");
  assert(calls.some((c) => c.method === "closeForumTopic" && c.body.message_thread_id === 486));
  // D-33 icons: open topics get one, closed (rules/feed/legacy) get none, no icon reused
  const ic = (name: RegExp) => [...calls].reverse().find((c) => /ForumTopic$/.test(c.method) && name.test(c.body.name ?? ""))?.body.icon_custom_emoji_id;
  assertEquals([ic(/Post Locum/), ic(/Post Hiring/), ic(/Medical Events/), ic(/Suppliers/)], ["e1", "e2", "e3", "e4"]);
  assert(!ic(/Rules/), "closed topics: no icon");
  assert(!calls.some((c) => c.method === "createForumTopic" && /Locum & Vacancies/.test(c.body.name)), "no 📰 topic created");
  // D-38: 🩺 / 🧑‍⚕️ / 📋 closed to members (view-only) + signpost pin pointing to ✍️ / 💼; no template there
  const tids = Object.fromEntries((await sql`select key, thread_id from tg_topics`).map((t) => [t.key, Number(t.thread_id)]));
  for (const k of ["doctor", "ca", "hiring"]) {
    const th = tids[k];
    assert(calls.some((c) => c.method === "closeForumTopic" && c.body.message_thread_id === th), `${k} closed to members`);
    const p = calls.find((c) => c.method === "sendMessage" && c.body.message_thread_id === th);
    assert(p && /View only/.test(p.body.text) && !/<pre>/.test(p.body.text), `${k} view-only pin`);
  }
  assert(calls.some((c) => c.method === "reopenForumTopic" && c.body.message_thread_id === tids.intake), "✍️ stays open");
  assert(!dir.body.text.includes("post straight"), "directory no longer says post into 🩺");
  assert(calls.some((c) => c.method === "editForumTopic" && c.body.message_thread_id === 486 && c.body.icon_custom_emoji_id === ""));
  assert(calls.some((c) => c.method === "sendMessage" && /Share a medical event/.test(c.body.text)), "events template pinned");
  const tplPin = calls.find((c) => c.method === "sendMessage" && /LOCUM NEEDED/.test(c.body.text));
  const cp = tplPin?.body.reply_markup?.inline_keyboard?.[0]?.[0]?.copy_text?.text as string | undefined;
  assert(cp && cp.startsWith("LOCUM NEEDED") && cp.length <= 256, "template pin has a native copy button (≤256 chars)");
  const moved = calls.find((c) => c.method === "sendMessage" && c.body.message_thread_id === 486);
  assert(moved && /Medical Events/.test(moved.body.text));
  // second run edits pins in place, sends nothing new
  calls.length = 0;
  await runSetup(new Tg("1:T", f, 0), sql as never, opts);
  assertEquals(calls.filter((c) => c.method === "sendMessage").length, 0);
  // rate-limited edits must NOT post duplicate pins (go-live incident 7 Dec: ✍️ got a 2nd template)
  flood = true; calls.length = 0;
  const r3 = await runSetup(new Tg("1:T", f, 0), sql as never, opts);
  assertEquals(calls.filter((c) => c.method === "sendMessage").length, 0, "no duplicate pins on 429");
  assert((r3.log as string[]).some((l) => l.includes("✖ pin") && l.includes("Too Many")));
  flood = false;
  await sql`delete from tg_topics`; await sql`delete from app_kv where key like 'pin:%'`; await sql`delete from tg_topic_seen`;
  await sql.end();
});

Deno.test({ name: "D-32 backfill_move: forwards ≤20 into topic, deletes originals, bulk deletes the rest", ignore: !DB, sanitizeResources: false, sanitizeOps: false }, async () => {
  const { runBackfillMove } = await import("../cron/backfill_move.ts");
  const sql = postgres(DB!, { prepare: false, max: 2, onnotice: () => {} });
  await sql`delete from backfill_actions`; await sql`delete from tg_topics`;
  await sql`insert into tg_topics values ('doctor', ${GID}, 32603, '🩺'), ('hiring', ${GID}, 32610, '📋')`;
  await sql`insert into backfill_actions (msg_id, action, topic) select g, 'forward', case when g % 2 = 0 then 'doctor' else 'hiring' end from generate_series(1, 25) g`;
  await sql`insert into backfill_actions (msg_id, action) select g, 'delete' from generate_series(100, 349) g`;
  const calls: { method: string; body: any }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    const method = String(url).split("/").pop()!; const body = JSON.parse(String(init.body)); calls.push({ method, body });
    return new Response(JSON.stringify({ ok: true, result: method === "forwardMessages" ? body.message_ids.map((i: number) => ({ message_id: 9000 + i })) : true }));
  }) as typeof fetch;
  const ctx = { sql, tg: new Tg("1:T", f, 0), env: { TG_GROUP_ID: GID } } as any;
  const r1 = await runBackfillMove(ctx);
  assertEquals([r1.forwarded, r1.remaining.fwd, r1.remaining.del], [20, 5, 0]);
  const fw = calls.filter((c) => c.method === "forwardMessages");
  assert(fw.every((c) => c.body.disable_notification && [32603, 32610].includes(c.body.message_thread_id)));
  assertEquals(calls.filter((c) => c.method === "deleteMessages").reduce((n, c) => n + c.body.message_ids.length, 0), 20 + 250);
  const r2 = await runBackfillMove(ctx);
  assertEquals([r2.forwarded, r2.remaining.fwd], [5, 0]);
  await sql`delete from backfill_actions`; await sql`delete from tg_topics`; await sql.end();
});

Deno.test({ name: "D-41 backfill_cards: complete posts → silent cards, no alerts; incomplete/dup/past skipped", ignore: !DB, sanitizeResources: false, sanitizeOps: false }, async () => {
  const { runBackfillCards } = await import("../cron/backfill_cards.ts");
  const sql = postgres(DB!, { prepare: false, max: 2, onnotice: () => {}, types: { bigint: postgres.BigInt } });
  await sql`delete from backfill_cards`; await sql`delete from tg_topics`;
  await sql`insert into tg_topics values ('doctor', ${GID}, 32603, '🩺'), ('ca', ${GID}, 32605, '🧑‍⚕️')`;
  const post = `Locum doctor needed
📍 Klinik Bahagia, Puchong, Selangor
📅 01/12/2026, 28/12/2026 9am-6pm
💰 RM45/hr
Contact Dr Lim 012-345 6789`;
  // D-45: job posters are clinics
  await sql`insert into profiles (tg_user_id, role, segment, display_name) values (880001, 'clinic', 'clinic_provider', 'Dr Lim'), (880002, 'clinic', 'clinic_provider', 'Klinik X'), (880003, 'clinic', 'clinic_provider', 'Dr Old') on conflict (tg_user_id) do update set role = 'clinic', segment = 'clinic_provider'`;
  await sql`select fn_save_clinic(id, 'Klinik ' || tg_user_id, '03-1234 5678', 'k' || tg_user_id || '@klinik.my') from profiles where tg_user_id in (880001, 880002, 880003)`;
  await sql`insert into backfill_cards (msg_id, topic, sender_tg, sender_name, body, posted_at) values
    (1, 'doctor', 880001, 'Dr Lim', ${post}, now() - interval '3 days'),
    (2, 'doctor', 880001, 'Dr Lim', ${post}, now() - interval '2 days'),
    (3, 'ca', 880002, 'Klinik X', 'Need Clinic Assistant urgently, pm me', now() - interval '2 days'),
    (4, 'doctor', 880003, 'Dr Old', ${post.replace("28/12/2026", "02/12/2026")}, now() - interval '9 days')`;
  const calls: { method: string; body: any }[] = []; let mid = 500;
  const f = (async (url: string, init: RequestInit) => {
    const method = String(url).split("/").pop()!; const body = JSON.parse(String(init.body)); calls.push({ method, body });
    return new Response(JSON.stringify({ ok: true, result: method === "sendMessage" ? { message_id: ++mid } : true }));
  }) as typeof fetch;
  const ctx = { sql, tg: new Tg("1:T", f, 0), env: { TG_GROUP_ID: GID, TG_BOT_USERNAME: "GPLocumJomBot", WEB_URL: "https://app", TG_ADMIN_IDS: [1] },
    now: () => new Date("2026-12-07T10:00:00Z") } as any;
  const r = await runBackfillCards(ctx);
  assertEquals([r.processed, r.published, r.dup, r.incomplete, r.past, r.remaining], [4, 1, 1, 1, 1, 0], JSON.stringify(r));
  const sends = calls.filter((c) => c.method === "sendMessage");
  assertEquals(sends.length, 1, "only the card, no DMs/admin pings/notices");
  assert(sends[0].body.disable_notification && sends[0].body.message_thread_id === 32603, "silent card in 🩺");
  assert(!sends[0].body.text.includes("345 6789"), "phone stripped");
  assert(!calls.some((c) => c.method === "deleteMessage"), "never deletes (owner script does)");
  const [{ ref }] = await sql`select ref from backfill_cards where msg_id = 1`;
  const [{ q }] = await sql`select count(*)::int q from alert_deliveries d join listings l on l.id = d.listing_id where l.ref = ${ref} and d.status = 'queued'`;
  assertEquals(q, 0, "no alerts for old posts");
  const [{ first }] = await sql`select min(slot_date)::text first from listing_slots s join listings l on l.id = s.listing_id where l.ref = ${ref}`;
  assertEquals(first, "2026-12-28", "past dates dropped from converted card");
  await sql`delete from backfill_cards`; await sql`delete from tg_topics`; await sql.end();
});

Deno.test({ name: "D-42 resume_stuck: one continue DM per stuck person; skips 'Not now' and closed listings", ignore: !DB, sanitizeResources: false, sanitizeOps: false }, async () => {
  const { resumeStuck } = await import("../cron/resume_stuck.ts");
  const sql = postgres(DB!, { prepare: false, max: 2, onnotice: () => {} });
  await sql`delete from bot_state`;
  await sql`insert into profiles (tg_user_id, tg_started_bot, display_name) values (990001, true, 'A'), (990002, true, 'B'), (990003, true, 'C') on conflict do nothing`;
  await sql`update profiles set role = 'clinic', segment = 'clinic_provider' where tg_user_id = 990001`;
  await sql`select fn_save_clinic(id, 'Klinik A', '03-1234 5678', 'a@klinik.my') from profiles where tg_user_id = 990001`;
  const [{ id: pid }] = await sql`select id from profiles where tg_user_id = 990001`;
  const [{ ref }] = await sql`insert into listings (kind, role_needed, poster_id, area, status, source) values ('locum_vacancy', 'doctor', ${pid}, 'Puchong', 'draft', 'telegram') returning ref`;
  await sql`update listings set status = 'open', rate_amount_sen = 4000, rate_unit = 'hour', state_id = (select id from regions where level = 1 limit 1) where ref = ${ref}`;
  const [{ id: pb }] = await sql`select id from profiles where tg_user_id = 990002`;
  await sql`insert into consent_log (profile_id, purpose, granted, channel, notice_version, basis) values (${pb}, 'platform_use', false, 'telegram', 'v1', 'explicit')`;
  await sql`insert into bot_state (tg_user_id, step, data, updated_at) values
    (990001, 'need_phone', ${sql.json({ ref })}, now() - interval '2 hours'),
    (990002, 'pending', ${sql.json({ payload: `apply_${ref}` })}, now() - interval '2 hours'),
    (990003, 'pending', ${sql.json({ payload: "apply_V9999" })}, now() - interval '2 hours')`;
  const calls: { method: string; body: any }[] = [];
  const f = (async (url: string, init: RequestInit) => { calls.push({ method: String(url).split("/").pop()!, body: JSON.parse(String(init.body)) }); return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } })); }) as typeof fetch;
  const r = await resumeStuck({ sql, tg: new Tg("1:T", f, 0), env: { TG_BOT_USERNAME: "GPLocumJomBot" } } as any);
  assertEquals(r.sent, 1);
  assertEquals(calls[0].body.chat_id, 990001);
  assert(calls[0].body.reply_markup.inline_keyboard[0][0].url.endsWith(`start=apply_${ref}`));
  assertEquals((await sql`select count(*)::int n from bot_state where tg_user_id = 990001`)[0].n, 0, "stale step cleared");
  await sql`delete from bot_state`; await sql.end();
});

Deno.test({ name: "sweep: job filled → pending applications closed + applicant told; non-Latin name alone isn't challenged", ignore: !DB, sanitizeResources: false, sanitizeOps: false }, async () => {
  const { setListingStatus } = await import("../_shared/service.ts");
  const { screenJoin } = await import("../_shared/screen.ts");
  const sql = postgres(DB!, { prepare: false, max: 2, onnotice: () => {} });
  await sql`insert into profiles (tg_user_id, tg_started_bot, display_name) values (991001, true, 'Poster'), (991002, true, 'Applicant'), (991003, false, 'Quiet') on conflict do nothing`;
  await sql`update profiles set role = 'clinic', segment = 'clinic_provider' where tg_user_id = 991001`;
  await sql`select fn_save_clinic(id, 'Klinik P', '03-1234 5678', 'p@klinik.my') from profiles where tg_user_id = 991001`;
  await sql`update profiles set phone = '+60123000002' where tg_user_id in (991002, 991003)`;
  const [{ id: pid }] = await sql`select id from profiles where tg_user_id = 991001`;
  const [{ ref, id: lid }] = await sql`insert into listings (kind, role_needed, poster_id, area, status, source) values ('locum_vacancy', 'ca', ${pid}, 'Puchong', 'draft', 'telegram') returning ref, id`;
  await sql`update listings set status = 'open', rate_amount_sen = 1500, rate_unit = 'hour', state_id = (select id from regions where level = 1 limit 1) where ref = ${ref}`;
  await sql.begin(async (t) => {
    await t`set local session_replication_role = replica`;
    await t`insert into applications (listing_id, applicant_id) select ${lid}, id from profiles where tg_user_id in (991002, 991003)`;
  });
  const calls: { method: string; body: any }[] = [];
  const f = (async (url: string, init: RequestInit) => { calls.push({ method: String(url).split("/").pop()!, body: JSON.parse(String(init.body)) }); return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } })); }) as typeof fetch;
  await setListingStatus({ sql, tg: new Tg("1:T", f, 0), env: { TG_BOT_USERNAME: "GPLocumJomBot", WEB_URL: "https://x.test/jl", TG_GROUP_ID: GID } } as any, ref, pid, "filled");
  assertEquals((await sql`select count(*)::int n from applications where listing_id = ${lid} and status = 'declined'`)[0].n, 2);
  const dms = calls.filter((c) => c.method === "sendMessage" && c.body.chat_id === 991002);
  assertEquals(dms.length, 1); assert(dms[0].body.text.includes("has been filled"));
  assertEquals(calls.filter((c) => c.body.chat_id === 991003).length, 0, "no DM to someone who never started the bot");
  const s = screenJoin({ user: { id: 1, is_bot: false, first_name: "陈美玲", username: "mlchen" } } as any);
  assert(s.score < 15, "non-Latin name alone → instant approve");
  await sql`delete from applications where listing_id = ${lid}`; await sql.end();
});

Deno.test({ name: "admin watch: >15 min waits → one DM per item with action buttons, never repeated", ignore: !DB, sanitizeResources: false, sanitizeOps: false }, async () => {
  const { adminWatch } = await import("../cron/admin_watch.ts");
  const sql = postgres(DB!, { prepare: false, max: 2, onnotice: () => {} });
  await sql`delete from admin_watch`; await sql`delete from bot_state`; await sql`delete from join_requests`; await sql`delete from promos`;
  await sql`insert into profiles (tg_user_id, tg_started_bot, display_name) values (992001, true, 'Stuck <Sam>'), (992002, true, 'Fresh') on conflict do nothing`;
  await sql`insert into bot_state (tg_user_id, step, data, updated_at) values (992001, 'need_phone', ${sql.json({ ref: "V0001" })}, now() - interval '20 minutes'),
    (992002, 'pending', ${sql.json({})}, now() - interval '5 minutes')`;
  const [jr] = await sql`insert into join_requests (chat_id, tg_user_id, status, score, reasons, created_at) values (${GID}, 992003, 'challenged', 15, ${["no_latin_name"]}, now() - interval '16 minutes') returning id`;
  await sql`insert into join_requests (chat_id, tg_user_id, status, score, reasons) values (${GID}, 992004, 'challenged', 15, ${["x"]})`;   // only 0 min → not yet
  const [pr] = await sql`insert into promos (text, created_at) values ('Bur sale 20% off', now() - interval '1 hour') returning id`;
  const calls: { method: string; body: any }[] = [];
  const f = (async (url: string, init: RequestInit) => { calls.push({ method: String(url).split("/").pop()!, body: JSON.parse(String(init.body)) }); return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } })); }) as typeof fetch;
  const ctx = { sql, tg: new Tg("1:T", f, 0), env: { TG_ADMIN_IDS: [111, 222] } } as any;
  assertEquals((await adminWatch(ctx)).notified, 2);
  assertEquals(calls.length, 4, "2 items × 2 admins (D-52: stuck members no longer DM admins)");
  const t = calls.map((c) => c.body.text).join("\n");
  assert(t.includes("Join request held") && t.includes("Bur sale") && !t.includes("Stuck"));
  assert(!t.includes("Fresh"), "under 15 min not reported");
  const btn = calls.flatMap((c) => c.body.reply_markup?.inline_keyboard?.[0] ?? []).map((b: any) => b.callback_data);
  assert(btn.includes(`adm:jok:${jr.id}`) && btn.includes(`adm:pok:${pr.id}`));
  calls.length = 0;
  assertEquals((await adminWatch(ctx)).notified, 0, "deduped"); assertEquals(calls.length, 0);
  await sql`delete from admin_watch`;
  const blocked = (async () => new Response(JSON.stringify({ ok: false, error_code: 403, description: "bot can't initiate conversation with a user" }))) as typeof fetch;
  assertEquals((await adminWatch({ ...ctx, tg: new Tg("1:T", blocked, 0) })).notified, 0);
  assertEquals((await sql`select count(*)::int n from admin_watch`)[0].n, 0, "undelivered items are retried next tick");
  await sql`delete from admin_watch`; await sql`delete from bot_state`; await sql`delete from join_requests`; await sql`delete from promos`; await sql.end();
});
