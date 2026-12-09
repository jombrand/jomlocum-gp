// Moderation pipeline: regex prefilter → (optional) Claude classifier → decision.
// Rules: never judge rate amount (D-2, Competition Act 2010 s.4). Send redacted listing text only (PDPA).
import { Extracted, extract, missingFields } from "./extract.ts";

export type Decision = "approve" | "reject" | "review";
export type RCode = "R1" | "R2" | "R3" | "R4" | "R5" | "R6" | "R7" | "R8" | "R9" | "R10";

export interface Prefilter {
  redacted: string;            // phones/emails/links/IC removed — safe to store + send to API
  hits: string[];              // phone, email, link, wa_link, mykad, spam:<word>, discrim, abuse
  hardReject?: RCode;
}

const PHONE = /(?:\+?6?0\s?1\d[\s\-]?\d{3,4}[\s\-]?\d{4})|(?:\+?6?0[3-9][\s\-]?\d{3,4}[\s\-]?\d{4})/g;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/g;
const WALINK = /(?:https?:\/\/)?(?:wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com)\/\S*/gi;
const TGLINK = /(?:https?:\/\/)?t\.me\/\S+|@[a-z][a-z0-9_]{4,}/gi;
const URL = /https?:\/\/\S+|www\.\S+/gi;
// MyKad = YYMMDD-PB-#### with a real month/day; checked AFTER phones/wa.me links are stripped (12-digit 60xxxxxxxxxx phones matched before).
const MYKAD = /(?<![\d+\/])\b(?!601\d{9}\b)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])-?\d{2}-?\d{4}\b/;
const SPAM = /\b(crypto|bitcoin|btc|usdt|forex|binary option|investment|invest now|passive income|earn rm|side income|mlm|loan|pinjaman|casino|betting|judi|togel|4d|slot game|airdrop|giveaway|followers|sugar ?(daddy|baby)|onlyfans|escort|vpn|netflix|seo services?|click here|join my channel)\b/i;
const NON_MEDICAL = /\b(dentists?|dental|klinik pergigian|pergigian|gigi|dsa|dental surgery assistants?|veterinar\w*|beautician|spa therapist)\b/i;
const MEDICAL = /\b(medical|doctor|dr|mo|gp|locum|klinik|poliklinik|perubatan|clinic|assistant|ma|ppp|apc|session|sesi)\b/i;
const DISCRIM = /\b((malay|chinese|indian|bumiputera?|muslim|non[- ]?muslim|christian)\s+(only|preferred|candidates? only))\b/i;   // D-31: gender + marital preferences are kept as card notes, not R5
const ABUSE = /\b(bodoh|babi|sial|fuck|shit|bastard|stupid)\b/i;
const PATIENT = /\b(patient\s+(name|ic|details)|nama pesakit|x-?ray of|case photo)\b/i;

const has = (re: RegExp, s: string) => { re.lastIndex = 0; const r = re.test(s); re.lastIndex = 0; return r; };

export function prefilter(text: string): Prefilter {
  const hits: string[] = [];
  let hardReject: RCode | undefined;
  let r = text;
  if (MYKAD.test(text.replace(WALINK, " ").replace(URL, " ")) || PATIENT.test(text)) { hits.push("mykad_or_patient"); hardReject = "R4"; }
  if (hardReject) r = r.replace(new RegExp(MYKAD.source, "g"), "[removed]");   // before PHONE, which would eat a bare 12-digit IC
  if (has(WALINK, r)) { hits.push("wa_link"); r = r.replace(WALINK, "[contact via bot]"); }
  if (has(PHONE, r)) { hits.push("phone"); r = r.replace(PHONE, "[contact via bot]"); }
  if (has(EMAIL, r)) { hits.push("email"); r = r.replace(EMAIL, "[contact via bot]"); }
  if (has(TGLINK, r)) { hits.push("tg_link"); r = r.replace(TGLINK, "[link removed]"); }
  if (has(URL, r)) { hits.push("link"); r = r.replace(URL, "[link removed]"); }

  const spam = SPAM.exec(text);
  if (spam) { hits.push("spam:" + spam[1].toLowerCase()); hardReject ??= "R2"; }
  if (DISCRIM.test(text)) hits.push("discrim");
  if (ABUSE.test(text)) { hits.push("abuse"); hardReject ??= "R9"; }
  if (NON_MEDICAL.test(text) && !/\b(gp|medical officer|klinik perubatan|poliklinik)\b/i.test(text)) hits.push("non_medical");
  if (!MEDICAL.test(text)) hits.push("no_medical_terms");
  return { redacted: r.replace(/\[contact via bot\](\s*\/?\s*\[contact via bot\])+/g, "[contact via bot]").trim(), hits, hardReject };
}

export interface ClassifierOut {
  decision: Decision;
  rejection_code: RCode | null;
  confidence: number;
  flags: string[];
  fields: Partial<Omit<Extracted, "slots">> & { slots?: Extracted["slots"] };
}
export type Classifier = (redactedText: string, today: string) => Promise<ClassifierOut>;

export interface ModerationResult {
  decision: Decision;
  code?: RCode;
  confidence: number;
  flags: string[];
  extracted: Extracted;
  missing: string[];
  pre: Prefilter;
  model?: string;
  latency_ms?: number;
}

/** Offline rules (no API key / API down). Conservative: anything uncertain → review. */
function ruleDecision(pre: Prefilter, x: Extracted): { decision: Decision; code?: RCode; confidence: number; flags: string[] } {
  if (pre.hardReject) return { decision: "reject", code: pre.hardReject, confidence: 0.99, flags: pre.hits };
  if (pre.hits.includes("discrim")) return { decision: "reject", code: "R5", confidence: 0.9, flags: ["discriminatory"] };
  if (pre.hits.includes("non_medical")) return { decision: "reject", code: "R1", confidence: 0.86, flags: ["non_medical"] };
  if (pre.hits.includes("no_medical_terms") && !x.role_needed) return { decision: "review", confidence: 0.5, flags: ["off_topic?"] };
  // dates + a rate at a medical clinic with no "locum"/role word ("8,9,10 december / RM50/hr / KLINIK …") → human, not R10
  // clinic sale / takeover / equipment ads: not a job, but allowed after admin approval (D-30)
  if (/\b(for sale|untuk dijual|dijual|takeover|take over|clinic sale|jual klinik)\b/i.test(pre.redacted)) return { decision: "review", confidence: 0.6, flags: ["clinic_sale"] };
  if (!x.kind && !x.role_needed && x.slots.length && (x.rate_amount_sen || x.rate_percent)) return { decision: "review", confidence: 0.6, flags: ["listing_without_role?"] };
  if (!x.kind && !x.role_needed) return { decision: "reject", code: "R10", confidence: 0.85, flags: ["not_a_listing"] };
  return { decision: "approve", confidence: 0.9, flags: [] };
}

export async function moderateListing(text: string, opts: { now?: Date; classifier?: Classifier; model?: string; kindHint?: Extracted["kind"]; roleHint?: Extracted["role_needed"] } = {}): Promise<ModerationResult> {
  const now = opts.now ?? new Date();
  const pre = prefilter(text);
  const base = extract(pre.redacted, now);
  if (!base.kind && opts.kindHint) base.kind = opts.kindHint;
  let out = { ...ruleDecision(pre, base), extracted: base } as { decision: Decision; code?: RCode; confidence: number; flags: string[]; extracted: Extracted };
  let latency: number | undefined;
  if (opts.classifier && !pre.hardReject) {
    const t0 = Date.now();
    try {
      const c = await opts.classifier(pre.redacted, now.toISOString().slice(0, 10));
      latency = Date.now() - t0;
      const merged: Extracted = { ...base, slots: base.slots };
      for (const [k, v] of Object.entries(c.fields ?? {})) {
        if (v === null || v === undefined || v === "") continue;
        if (k === "slots" && Array.isArray(v) && v.length === 0) continue;
        (merged as unknown as Record<string, unknown>)[k] = v;
      }
      // never let the model set R8 (system-only) or police rate amounts
      const flags = (c.flags ?? []).filter((f) => !/rate|price|pay/i.test(f));
      const code = c.rejection_code === "R8" ? null : c.rejection_code;
      let decision: Decision = c.decision;
      if (decision === "approve" && (c.confidence < 0.85 || flags.length)) decision = "review";
      if (decision === "reject" && !code) decision = "review";
      out = { decision, code: code ?? undefined, confidence: c.confidence, flags, extracted: merged };
    } catch (e) {
      latency = Date.now() - t0;
      out.flags = [...out.flags, "classifier_error:" + String((e as Error).message).slice(0, 60)];
      if (out.decision === "approve") out.decision = "review";
    }
  }
  if (!out.extracted.kind && opts.kindHint) out.extracted.kind = opts.kindHint;
  if (!out.extracted.role_needed && opts.roleHint) out.extracted.role_needed = opts.roleHint;
  const missing = missingFields(out.extracted);
  return { ...out, missing, pre, model: opts.classifier ? opts.model : "rules", latency_ms: latency };
}

export async function sha256(s: string): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Chat-message guard for the open intake topic + DMs (not listings). */
export function isSpamMessage(text: string): RCode | undefined {
  const p = prefilter(text);
  if (p.hardReject) return p.hardReject;
  if (p.hits.includes("link") || p.hits.includes("tg_link")) return "R2";
  return undefined;
}
