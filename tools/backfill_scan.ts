// Backfill scan of a Telegram Desktop export (JSON) — DRY RUN, local only, nothing sent anywhere.
//   deno run -A tools/backfill_scan.ts data/result.json [--from 2026-12-01]
// Uses the live bot's rules (prefilter + extract + moderateListing, rules mode — no Claude call) to classify each message:
//   card → topic (doctor | ca | locums | hiring) · spam (R2) · profanity (R9) · patient data (R4) · unrelated (R1) · chat (R10)
//   · needs-review · service (join/leave) · suspected bot / channel sender
// Writes (gitignored data/): backfill_report.md (REDACTED: no phones, names, emails, links, IC) + backfill_plan.json (msg ids + verdicts).
// PII rule (CLAUDE.md): raw text never leaves this machine; report is redacted before writing; sender = short hash, never a name.
import { moderateListing, sha256 } from "../supabase/functions/_shared/moderate.ts";
import { topicKey } from "../supabase/functions/_shared/card.ts";

const PHONE = /(?:\+?6?0\s?1\d[\s-]?\d{3,4}[\s-]?\d{4})|(?:\+?6?0[3-9][\s-]?\d{3,4}[\s-]?\d{4})/g;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/g;
const LINK = /https?:\/\/\S+|wa\.me\/\S+|t\.me\/\S+|@\w{4,}/g;
const MYKAD = /\b\d{6}-?\d{2}-?\d{4}\b/g;
const NAME = /\b(Dr\.?|Doctor|Cik|Puan|Pn\.?|En\.?|Encik|Mr\.?|Ms\.?|Mrs\.?|Mdm\.?)\s+[A-Z][a-zA-Z'-]+(?:\s[A-Z][a-zA-Z'-]+)?/g;
export const redact = (t: string) => t.replace(MYKAD, "[IC]").replace(PHONE, "[PHONE]").replace(EMAIL, "[EMAIL]").replace(LINK, "[LINK]")
  .replace(NAME, (_m, h) => `${h} [NAME]`);

// deno-lint-ignore no-explicit-any
type Any = any;
export const flat = (t: Any): string => typeof t === "string" ? t : Array.isArray(t) ? t.map((x) => typeof x === "string" ? x : x?.text ?? "").join("") : "";

export interface Row { id: number; date: string; sender: string; verdict: string; topic?: string; code?: string; kind?: string; role?: string;
  missing?: string[]; flags?: string[]; snippet: string }

export async function scan(exp: Any, from: string) {
  const rows: Row[] = [];
  const seen = new Set<string>();   // R8 duplicate guard (service.ts findDuplicate): same poster + role + first slot date
  const msgs: Any[] = (exp.messages ?? []).filter((m: Any) => String(m.date ?? "") >= from);
  for (const m of msgs) {
    const sender = m.from_id ? (await sha256(String(m.from_id))).slice(0, 8) : "-";
    const base = { id: Number(m.id), date: String(m.date).slice(0, 16), sender };
    if (m.type === "service") { rows.push({ ...base, verdict: "service", code: m.action, snippet: "" }); continue; }
    const text = flat(m.text);
    const botLike = !!m.via_bot || /^channel/.test(String(m.from_id ?? "")) || /bot$|^jomlocum$/i.test(String(m.from ?? ""));
    if (!text.trim()) { rows.push({ ...base, verdict: botLike ? "bot_or_channel" : "media_only", snippet: m.media_type ?? m.mime_type ?? "media" }); continue; }
    const r = await moderateListing(text, { now: new Date(String(m.date)) });
    const snippet = redact(text).replace(/\s+/g, " ").slice(0, 110);
    let verdict: string, topic: string | undefined;
    if (botLike) verdict = "bot_or_channel";
    else if (r.decision === "reject" && r.code === "R1" && seen.has(`${sender}|R1`)) verdict = "duplicate_R8";
    else if (r.decision === "reject") verdict = ({ R2: "spam", R9: "profanity", R4: "patient_data", R1: "unrelated", R5: "discriminatory", R10: "chat" } as Record<string, string>)[r.code ?? ""] ?? `reject_${r.code}`;
    else if (r.decision === "review") verdict = "needs_review";
    else if (r.extracted.kind && r.extracted.role_needed) {
      const key = `${sender}|${r.extracted.kind}|${r.extracted.role_needed}|${r.extracted.slots[0]?.date ?? ""}|${(r.extracted.clinic_name ?? "").toLowerCase()}|${(r.extracted.area ?? "").toLowerCase()}`;
      if (seen.has(key)) verdict = "duplicate_R8";
      else { seen.add(key); verdict = r.missing.length ? "card_incomplete" : "card"; }
      topic = topicKey({ kind: r.extracted.kind, role_needed: r.extracted.role_needed });
    }
    else verdict = "needs_review";
    if (verdict === "unrelated") seen.add(`${sender}|R1`);
    rows.push({ ...base, verdict, topic, code: r.code, kind: r.extracted.kind, role: r.extracted.role_needed, missing: r.missing, flags: r.flags, snippet });
  }
  return rows;
}

const TOPIC: Record<string, string> = { doctor: "🩺 Find Doctor Locum Jobs", ca: "🧑‍⚕️ Find Clinic Assistant Locum Jobs", locums: "🙋 Available to Work", hiring: "📋 View Hiring Listings" };

export function report(rows: Row[], from: string, title: string) {
  const count = (f: (r: Row) => boolean) => rows.filter(f).length;
  const by = rows.reduce((a, r) => (a[r.verdict] = (a[r.verdict] ?? 0) + 1, a), {} as Record<string, number>);
  const senders = rows.reduce((a, r) => (r.verdict === "spam" || r.verdict === "profanity" ? (a[r.sender] = (a[r.sender] ?? 0) + 1) : 0, a), {} as Record<string, number>);
  const lines = [`# Backfill scan · ${title} · from ${from}`, "", `Messages scanned: **${rows.length}** · senders: ${new Set(rows.map((r) => r.sender)).size}`, "",
    "| Verdict | Count | Action (when approved) |", "|---|---:|---|",
    ...Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, v]) => `| ${k} | ${v} | ${({ card: "repost as card in topic", card_incomplete: "card + ask poster for missing fields", spam: "delete + strike sender", profanity: "delete + strike sender", patient_data: "delete + strike sender", unrelated: "delete", chat: "leave (old chat) or delete", needs_review: "admin /queue", bot_or_channel: "delete + ban sender", service: "ignore", media_only: "admin check", duplicate_R8: "delete; poster told the original is still live" } as Record<string, string>)[k] ?? "admin check"} |`),
    "", "## Cards by topic", "", "| Topic | Count |", "|---|---:|",
    ...Object.entries(TOPIC).map(([k, v]) => `| ${v} | ${count((r) => r.topic === k)} |`),
    "", "## Repeat offenders (spam/profanity, hashed sender)", "", ...Object.entries(senders).filter(([, n]) => n > 1).map(([s, n]) => `- ${s}: ${n}`), "",
    "## Messages (redacted)", "", "| Msg | Date | Sender | Verdict | Topic | Missing | Snippet |", "|---|---|---|---|---|---|---|",
    ...rows.filter((r) => r.verdict !== "service").map((r) => `| ${r.id} | ${r.date} | ${r.sender} | ${r.verdict}${r.code ? " " + r.code : ""} | ${r.topic ?? ""} | ${(r.missing ?? []).join(",")} | ${r.snippet.replace(/\|/g, "/")} |`)];
  return lines.join("\n");
}

if (import.meta.main) {
  const src = Deno.args[0];
  const fi = Deno.args.indexOf("--from");
  const from = fi >= 0 ? Deno.args[fi + 1] : "2026-12-01";
  if (!src) { console.error("usage: deno run -A tools/backfill_scan.ts data/result.json [--from 2026-12-01]"); Deno.exit(1); }
  const exp = JSON.parse(await Deno.readTextFile(src));
  const rows = await scan(exp, from);
  await Deno.mkdir("data", { recursive: true });
  await Deno.writeTextFile("data/backfill_report.md", report(rows, from, String(exp.name ?? "group")));
  await Deno.writeTextFile("data/backfill_plan.json", JSON.stringify(rows.map(({ snippet: _s, ...r }) => r), null, 1));
  const by = rows.reduce((a, r) => (a[r.verdict] = (a[r.verdict] ?? 0) + 1, a), {} as Record<string, number>);
  console.log(JSON.stringify({ scanned: rows.length, ...by }, null, 1));
}
