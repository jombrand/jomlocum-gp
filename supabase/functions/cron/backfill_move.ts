// D-32 one-off backfill move (job=backfill_move). Runs each minute via pg_cron until the queue is empty.
// Telegram allows ~20 messages/min into one group, so ≤20 forwards per run; deletes are bulk (deleteMessages, ≤100 ids).
// Bots cannot delete messages older than 48 h (Bot API), so for old posts run with deletes=false and remove them with
// tools/admin_delete.py (owner's admin account) using the id list from data/ (see RUNBOOK).
import type { Ctx } from "../_shared/service.ts";

export async function runBackfillMove(ctx: Ctx, perRun = 20, deletes = true) {
  const gid = ctx.env.TG_GROUP_ID;
  const topics = Object.fromEntries((await ctx.sql`select key, thread_id from tg_topics`).map((t) => [t.key, Number(t.thread_id)]));
  let forwarded = 0, deleted = 0; const errors: string[] = [];
  const batch = await ctx.sql`select msg_id, topic from backfill_actions where action = 'forward' and done_at is null order by msg_id limit ${perRun}`;
  const byTopic = new Map<string, number[]>();
  for (const r of batch) byTopic.set(r.topic, [...(byTopic.get(r.topic) ?? []), Number(r.msg_id)]);
  for (const [topic, ids] of byTopic) {
    if (!topics[topic]) { errors.push(`no topic ${topic}`); continue; }
    const res = await ctx.tg.call<{ message_id: number }[]>("forwardMessages",
      { chat_id: gid, from_chat_id: gid, message_ids: ids, message_thread_id: topics[topic], disable_notification: true });
    if (!res.ok) { errors.push(`forward ${topic}: ${res.description}`); if (res.error_code === 429) break; continue; }
    // skipped ids (already deleted by the poster) are simply not returned; mark all done, then delete the originals
    await ctx.sql`update backfill_actions set done_at = now() where msg_id in ${ctx.sql(ids)}`;
    forwarded += res.result?.length ?? 0;
    if (!deletes) continue;
    const d = await ctx.tg.call("deleteMessages", { chat_id: gid, message_ids: ids });
    if (!d.ok) errors.push(`delete originals: ${d.description}`); else deleted += ids.length;
  }
  // plain deletes: up to 5 × 100 per run
  for (let i = 0; i < (deletes ? 5 : 0); i++) {
    const ids = (await ctx.sql`select msg_id from backfill_actions where action = 'delete' and done_at is null order by msg_id limit 100`).map((r) => Number(r.msg_id));
    if (!ids.length) break;
    const d = await ctx.tg.call("deleteMessages", { chat_id: gid, message_ids: ids });
    if (!d.ok) { errors.push(`delete: ${d.description}`); await ctx.sql`update backfill_actions set error = ${d.description ?? "?"} where msg_id in ${ctx.sql(ids)}`; break; }
    await ctx.sql`update backfill_actions set done_at = now() where msg_id in ${ctx.sql(ids)}`;
    deleted += ids.length;
  }
  const [left] = await ctx.sql`select count(*) filter (where action = 'forward')::int fwd, count(*) filter (where action = 'delete')::int del
                                 from backfill_actions where done_at is null`;
  return { forwarded, deleted, remaining: left, errors };
}
