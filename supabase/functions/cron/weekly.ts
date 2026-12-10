// D-52 weekly job (Mon 09:00 MYT): jobs digest in the group (replaces last week's), stats DM to admins, one resume DM to stuck members.
// ?job=weekly&preview=1 → digest goes to admins' DMs only (no group post), stats DM still sent, no resume DMs.
import type { Ctx } from "../_shared/service.ts";
import { kb } from "../_shared/tg.ts";
import { resumeStuck } from "./resume_stuck.ts";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));
const TODAY = "(now() at time zone 'Asia/Kuala_Lumpur')::date";

export async function digestText(ctx: Ctx) {
  const [t] = await ctx.sql`select
      count(*) filter (where kind = 'locum_vacancy' and role_needed = 'doctor')::int doctor,
      count(*) filter (where kind = 'locum_vacancy' and role_needed in ('ca','ma'))::int ca,
      count(*) filter (where kind = 'locum_vacancy')::int locum_dates,
      count(distinct ref) filter (where kind = 'locum_vacancy')::int locum_posts
    from public_listing_dates where status = 'open' and slot_date between ${ctx.sql.unsafe(TODAY)} and ${ctx.sql.unsafe(TODAY)} + 6`;
  const byState = await ctx.sql`select state, count(*)::int n from public_listing_dates
     where status = 'open' and kind = 'locum_vacancy' and slot_date between ${ctx.sql.unsafe(TODAY)} and ${ctx.sql.unsafe(TODAY)} + 6 and state is not null
     group by state order by n desc, state limit 5`;
  const [h] = await ctx.sql`select count(*)::int n from listings where status = 'open' and kind = 'permanent'`;
  if (!t.locum_dates && !h.n) return null;
  const lines = [`🩺 <b>LocumJom this week</b>`, "",
    `📅 <b>${t.locum_dates}</b> locum date${t.locum_dates === 1 ? "" : "s"} open in the next 7 days (${t.doctor} doctor · ${t.ca} MA / clinic assistant)`,
    ...byState.map((s) => `   • ${esc(s.state)}: ${s.n}`),
    `💼 <b>${h.n}</b> hiring ad${h.n === 1 ? "" : "s"} open`, "",
    "Tap below to browse and apply in one tap. Want new jobs by DM? Start the bot and set an alert."];
  return lines.join("\n");
}

function digestKb(ctx: Ctx) {
  return kb([[{ text: "🔎 See all jobs", url: ctx.env.WEB_URL }], [{ text: "🔔 Get job alerts", url: `https://t.me/${ctx.env.TG_BOT_USERNAME}?start=ob_digest` }]]);
}

export async function postDigest(ctx: Ctx, preview: boolean) {
  const text = await digestText(ctx);
  if (!text) return { digest: "nothing open" };
  if (preview) {
    for (const a of ctx.env.TG_ADMIN_IDS) await ctx.tg.send(a, `👀 <b>PREVIEW (not posted)</b>\n\n${text}`, { reply_markup: digestKb(ctx) });
    return { digest: "preview" };
  }
  const r = await ctx.tg.send(ctx.env.TG_GROUP_ID, text, { reply_markup: digestKb(ctx), disable_notification: true });
  if (!r.ok || !r.result) return { digest: `error ${r.description ?? ""}` };
  const [old] = await ctx.sql`select value from app_kv where key = 'digest_msg'`;
  if (old?.value?.message_id) await ctx.tg.del(ctx.env.TG_GROUP_ID, Number(old.value.message_id));   // keep General clean: only the latest digest
  await ctx.sql`insert into app_kv (key, value) values ('digest_msg', ${ctx.sql.json({ message_id: r.result.message_id })})
                on conflict (key) do update set value = excluded.value`;
  return { digest: r.result.message_id };
}

export async function statsText(ctx: Ctx) {
  const [s] = await ctx.sql`select
    (select count(*) from profiles where onboarded_at is not null and erased_at is null)::int onboarded,
    (select count(*) from profiles where onboarded_at > now() - interval '7 days')::int onboarded_7d,
    (select count(*) from profiles where tg_started_bot and erased_at is null)::int started_bot,
    (select count(*) from profiles where phone is not null and erased_at is null)::int with_phone,
    (select count(*) from listings where posted_at > now() - interval '7 days')::int posted_7d,
    (select count(*) from listings where status = 'open')::int open_now,
    (select count(*) from applications where created_at > now() - interval '7 days')::int apps_7d,
    (select count(*) from applications where status = 'accepted' and decided_at > now() - interval '7 days')::int accepted_7d,
    (select count(*) from listings where filled_at > now() - interval '7 days')::int filled_7d,
    (select count(*) from saved_searches where active)::int alerts,
    (select count(*) from feedback where created_at > now() - interval '7 days')::int feedback_7d,
    (select count(*) from join_requests where created_at > now() - interval '7 days')::int join_requests_7d,
    (select count(*) from audit_log where action = 'onboard_link' and created_at > now() - interval '7 days')::int link_taps_7d,
    pg_database_size(current_database()) db_bytes`;
  const fill = await ctx.sql`select fill_source, count(*)::int n from listings where fill_answered_at > now() - interval '30 days' group by 1 order by 2 desc`;
  const notes = await ctx.sql`select ref, fill_note from listings where fill_note is not null and fill_answered_at > now() - interval '7 days' order by fill_answered_at desc limit 5`;
  const mc = await ctx.tg.call<number>("getChatMemberCount", { chat_id: ctx.env.TG_GROUP_ID });
  const members = mc.ok ? Number(mc.result) : 0;
  const pct = (a: number, b: number) => (b ? `${(100 * a / b).toFixed(1)}%` : "–");
  const mb = (Number(s.db_bytes) / 1048576).toFixed(0);
  return [`📊 <b>Weekly stats</b> (last 7 days)`, "",
    `<b>Members</b>`, `Group: ${members}`, `Onboarded: ${s.onboarded} (${pct(s.onboarded, members)}) · +${s.onboarded_7d} this week`,
    `Started bot: ${s.started_bot} · with phone: ${s.with_phone} · alerts on: ${s.alerts}`, `Link taps: ${s.link_taps_7d} · join requests: ${s.join_requests_7d}`, "",
    `<b>Jobs</b>`, `New posts: ${s.posted_7d} · open now: ${s.open_now}`, `Applications: ${s.apps_7d} · accepted: ${s.accepted_7d} · filled: ${s.filled_7d}`,
    `Fill survey (30 days): ${fill.length ? fill.map((f) => `${f.fill_source} ${f.n}`).join(" · ") : "no answers yet"}`,
    ...(notes.length ? ["", "<b>What would have helped</b>", ...notes.map((n) => `• ${n.ref}: ${esc(n.fill_note).slice(0, 200)}`)] : []), "",
    `<b>Free tier</b>`, `Database: ${mb} MB of 500 MB (${pct(Number(mb), 500)})`, `Feedback this week: ${s.feedback_7d}`,
    `Function calls: check Supabase → Usage (limit 500k/month)`].join("\n");
}

export async function runWeekly(ctx: Ctx, preview = false) {
  const digest = await postDigest(ctx, preview);
  const text = await statsText(ctx);
  let stats = 0;
  for (const a of ctx.env.TG_ADMIN_IDS) if ((await ctx.tg.send(a, text)).ok) stats++;
  const resumed = preview ? { skipped: "preview" } : await resumeStuck(ctx);
  return { ...digest, stats_sent: stats, resumed };
}
