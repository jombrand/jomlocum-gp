// D-32: plan the one-off move of backfilled posts (local, nothing sent anywhere).
//   deno run -A tools/backfill_moves.ts data/result.json [--today 2026-12-07]
// Open listings (last work date ≥ today; hiring posted in the last 30 days; undated posted in the last 14 days):
//   forward the LATEST version to its topic (🩺 doctor · 🧑‍⚕️ ca · 📋 hiring · 🙋 locums), delete every older repost.
// Expired listings: delete all copies. Anything else (chat, review, off-topic, bot, service) is left alone.
// Output: data/backfill_moves.sql (message ids + topic only — no text, no names) + a summary on stdout.
import { moderateListing, sha256 } from "../supabase/functions/_shared/moderate.ts";
import { topicKey } from "../supabase/functions/_shared/card.ts";
import { flat } from "./backfill_scan.ts";

// deno-lint-ignore no-explicit-any
type Any = any;
export interface Move { id: number; action: "forward" | "delete"; topic?: string }

export async function planMoves(exp: Any, today: string, from = "2026-11-01"): Promise<Move[]> {
  const day = (base: string, n: number) => new Date(Date.parse(base) - n * 86400e3).toISOString().slice(0, 10);
  const groups = new Map<string, { id: number; date: string; topic: string; last?: string }[]>();
  for (const m of exp.messages ?? []) {
    if (m.type !== "message" || String(m.date) < from || m.via_bot || /bot$|^jomlocum$/i.test(String(m.from ?? ""))) continue;
    const text = flat(m.text); if (!text.trim()) continue;
    const r = await moderateListing(text, { now: new Date(String(m.date)) });
    const x = r.extracted;
    if (r.decision !== "approve" || !x.kind || !x.role_needed) continue;
    const sender = (await sha256(String(m.from_id))).slice(0, 8);
    const key = [sender, x.kind, x.role_needed, x.slots[0]?.date ?? "", (x.clinic_name ?? "").toLowerCase(), (x.area ?? "").toLowerCase()].join("|");
    const topic = topicKey({ kind: x.kind, role_needed: x.role_needed });
    groups.set(key, [...(groups.get(key) ?? []), { id: Number(m.id), date: String(m.date).slice(0, 10), topic, last: x.slots.map((s) => s.date).sort().pop() }]);
  }
  const out: Move[] = [];
  for (const g of groups.values()) {
    g.sort((a, b) => a.id - b.id);
    const latest = g[g.length - 1];
    const open = latest.topic === "hiring" ? latest.date >= day(today, 30)
      : latest.last ? latest.last >= today : latest.date >= day(today, 14);
    for (const m of g) out.push(open && m === latest ? { id: m.id, action: "forward", topic: m.topic } : { id: m.id, action: "delete" });
  }
  return out.sort((a, b) => a.id - b.id);
}

if (import.meta.main) {
  const file = Deno.args[0] ?? "data/result.json";
  const ti = Deno.args.indexOf("--today");
  const today = ti >= 0 ? Deno.args[ti + 1] : new Date().toISOString().slice(0, 10);
  const moves = await planMoves(JSON.parse(await Deno.readTextFile(file)), today);
  const sum: Record<string, number> = {};
  for (const m of moves) sum[m.action + (m.topic ? `:${m.topic}` : "")] = (sum[m.action + (m.topic ? `:${m.topic}` : "")] ?? 0) + 1;
  const rows = moves.map((m) => `(${m.id},'${m.action}',${m.topic ? `'${m.topic}'` : "null"})`);
  await Deno.writeTextFile("data/backfill_moves.sql",
    `insert into backfill_actions (msg_id, action, topic) values\n${rows.join(",\n")}\non conflict (msg_id) do nothing;\n`);
  console.log(JSON.stringify({ today, ...sum }, null, 1));
}
