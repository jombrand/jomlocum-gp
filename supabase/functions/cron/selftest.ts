// Production self-test (cron ?job=selftest): pushes synthetic updates through the real bot handler on the real DB,
// with dry run forced ON and a Telegram stub that refuses every call → proves the live pipeline without touching the group.
// Synthetic users have ids 999000001.. ; their rows are deleted afterwards (moderation_log rows kept only in the response).
import { Tg } from "../_shared/tg.ts";
import { handleUpdate } from "../bot/handler.ts";
import { topicKey } from "../_shared/card.ts";
import type { Ctx } from "../_shared/service.ts";

const CASES: [string, string, string][] = [   // [label, topic key to post in, text]
  ["doctor locum", "intake", "Need locum doctor Sat 19/12 9am-6pm Puchong RM40/hr or 40% Klinik Senyum. Contact Dr Lim 012-3456789"],
  ["Clinic Assistant locum", "intake", "URGENT Clinic Assistant locum tomorrow full day @ Smile Medical Studio Cheras RM100/day pm Kak Ani"],
  ["available", "intake", "Hi I'm available for locum doctor 20 Dec around PJ, RM45/hr. APC 2027"],
  ["hiring (hiring topic)", "hiring_post", "Klinik Gigi Ceria Shah Alam needs a full-time doctor, basic RM6000/month. Contact Dr Tan"],
  ["missing rate", "intake", "Need Clinic Assistant locum at Smile Medical Studio Cheras 20 Dec full day. Rate negotiable"],
  ["crypto spam", "intake", "Earn RM5000 weekly passive income with crypto forex! DM me now, limited slots"],
  ["profanity", "intake", "you stupid bodoh clinic, babi punya bos"],
  ["unrelated (GP)", "intake", "Klinik GP needs locum doctor MO Sat 19/12 RM60/hr Klang"],
  ["patient data", "intake", "Patient Ahmad IC 900101-10-1234 needs RCT, any doctor free?"],
  ["chat", "intake", "Anyone know a good medical lab in Ipoh?"],
];

export async function runSelftest(ctx: Ctx) {
  const blocked: string[] = [];
  const stub = new Tg("stub", async (url) => { blocked.push(String(url).split("/").pop() ?? "?"); throw new Error("selftest: Telegram calls are blocked"); });
  const topics = Object.fromEntries((await ctx.sql`select key, thread_id from tg_topics`).map((t) => [t.key, Number(t.thread_id)]));
  const tctx: Ctx = { ...ctx, tg: stub, env: { ...ctx.env, INTAKE_DRY_RUN: true, JOIN_DRY_RUN: true }, classifier: ctx.classifier };
  const startId = Number((await ctx.sql`select coalesce(max(id), 0) m from moderation_log`)[0].m);
  const results = [];
  let i = 0;
  for (const [label, topic, text] of CASES) {
    i++;
    const uid = 999000000 + i;
    const err = await handleUpdate(tctx, { update_id: -i, message: { message_id: -i, date: Math.floor(Date.now() / 1000), text,
      from: { id: uid, is_bot: false, first_name: "Selftest" }, chat: { id: ctx.env.TG_GROUP_ID, type: "supergroup" },
      message_thread_id: topics[topic], is_topic_message: true } }).then(() => null, (e) => String(e?.message ?? e));
    const [m] = await ctx.sql`select decision, rejection_code, extracted, dry_run, model from moderation_log where id > ${startId} and tg_user_id = ${uid} order by id desc limit 1`;
    const x = m?.extracted ?? {};
    results.push({ case: label, posted_in: topic, decision: m?.decision ?? "none", code: m?.rejection_code ?? null, dry_run: m?.dry_run ?? null, model: m?.model ?? null,
      would_route_to: m?.decision === "approve" && x.kind && x.role_needed ? topicKey({ kind: x.kind, role_needed: x.role_needed }) : null,
      extracted: { kind: x.kind, role: x.role_needed, state: x.state, rate_sen: x.rate_amount_sen ?? null, pct: x.rate_percent ?? null, clinic: x.clinic_name ? "✓" : null },
      error: err });
  }
  const ids = CASES.map((_, k) => 999000001 + k);
  await ctx.sql`delete from moderation_log where id > ${startId} and tg_user_id = any(${ids})`;
  await ctx.sql`delete from profiles where tg_user_id = any(${ids})`;
  return { ok: blocked.length === 0 && results.every((r) => r.dry_run === true && !r.error), telegram_calls_blocked: blocked, results };
}
