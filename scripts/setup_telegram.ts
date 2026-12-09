// Local runner for the Telegram setup (same code the cron function runs with ?job=setup&phase=…).
//   deno run -A scripts/setup_telegram.ts [probe|bot|group]
// Env: TG_BOT_TOKEN DB_URL WEBHOOK_URL TG_WEBHOOK_SECRET WEB_URL [TG_GROUP_ID] [TG_GROUP_USERNAME] [TOPIC_<KEY>=<existing thread id>]
// Manual (Telegram app only, no Bot API): group Public, "Approve new members" ON, Topics ON — see docs/RUNBOOK.md §1.
import postgres from "npm:postgres@3.4.5";
import { Tg } from "../supabase/functions/_shared/tg.ts";
import { runSetup, TOPICS, type Phase } from "../supabase/functions/_shared/setup.ts";

const env = (k: string, d?: string) => { const v = Deno.env.get(k) ?? d; if (v === undefined) throw new Error(`missing env ${k}`); return v; };
const phase = (Deno.args[0] ?? "probe") as Phase;
const sql = postgres(env("DB_URL"), { prepare: false });
const existingTopics = Object.fromEntries(TOPICS.flatMap((t) => { const v = Deno.env.get(`TOPIC_${t.key.toUpperCase()}`); return v ? [[t.key, Number(v)]] : []; }));
const out = await runSetup(new Tg(env("TG_BOT_TOKEN")), sql as never, {
  phase, groupId: Number(env("TG_GROUP_ID", "0")), groupUsername: env("TG_GROUP_USERNAME", "MYGROUP_PLACEHOLDER"),
  webhookUrl: env("WEBHOOK_URL"), webhookSecret: env("TG_WEBHOOK_SECRET"), webUrl: env("WEB_URL"), existingTopics,
});
console.log(JSON.stringify(out, null, 2));
await sql.end();
