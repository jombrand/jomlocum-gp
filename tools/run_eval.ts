// Score the intake extractor on eval/intake_eval.jsonl (reviewed rows only). Phase B gate: ≥90% field accuracy.
//   deno run -A tools/run_eval.ts            → regex extractor
//   deno run -A tools/run_eval.ts --claude   → + Claude classifier (needs ANTHROPIC_API_KEY; text is already redacted)
//   deno run -A tools/run_eval.ts --label    → fill `expected` from the extractor for rows with expected=null (then review by hand)
import { moderateListing } from "../supabase/functions/_shared/moderate.ts";
import { makeClaudeClassifier } from "../supabase/functions/_shared/claude.ts";

const FIELDS = ["role_needed", "kind", "state", "rate_amount_sen", "rate_percent", "first_date", "start"] as const;
const path = new URL("../eval/intake_eval.jsonl", import.meta.url);
const rows = (await Deno.readTextFile(path)).split("\n").filter(Boolean).map((l) => JSON.parse(l));
const key = Deno.env.get("ANTHROPIC_API_KEY");
const classifier = Deno.args.includes("--claude") && key ? makeClaudeClassifier(key) : undefined;

const pick = (x: any) => ({ role_needed: x.role_needed ?? null, kind: x.kind ?? null, state: x.state ?? null,
  rate_amount_sen: x.rate_amount_sen ?? null, rate_percent: x.rate_percent ? String(Number(x.rate_percent)) : null,
  first_date: x.slots?.[0]?.date ?? null, start: x.slots?.[0]?.start ?? null });

if (Deno.args.includes("--label")) {
  for (const r of rows) if (r.expected === null) r.expected = pick((await moderateListing(r.text, { now: new Date(r.date || Date.now()) })).extracted);
  await Deno.writeTextFile(path, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  console.log("pre-labelled; review each row and set reviewed=true");
  Deno.exit(0);
}
const scored = rows.filter((r) => r.reviewed && r.expected);
const hits: Record<string, number> = Object.fromEntries(FIELDS.map((f) => [f, 0]));
for (const r of scored) {
  const got = pick((await moderateListing(r.text, { now: new Date(r.date || Date.now()), classifier })).extracted);
  for (const f of FIELDS) if (String(got[f]) === String(r.expected[f])) hits[f]++;
}
const total = FIELDS.reduce((a, f) => a + hits[f], 0) / Math.max(1, scored.length * FIELDS.length);
console.table(Object.fromEntries(FIELDS.map((f) => [f, `${((100 * hits[f]) / Math.max(1, scored.length)).toFixed(1)}%`])));
console.log(`rows=${scored.length} overall=${(100 * total).toFixed(1)}% gate=${total >= 0.9 ? "PASS" : "FAIL"} (need ≥90%)`);
