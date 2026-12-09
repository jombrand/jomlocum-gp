// Deterministic listing extractor (regex). Baseline for the Claude classifier and the offline fallback.
// Money: integer sen only (string arithmetic, no floats).
import { findPlace } from "./geo.ts";

export type Kind = "locum_vacancy" | "permanent" | "available";
export type Role = "doctor" | "ca" | "ma";
export type RateUnit = "hour" | "day" | "session" | "month" | "percent";
export type DayPart = "morning" | "afternoon" | "evening" | "full_day" | "custom";

export interface Slot { date: string; part: DayPart; start?: string; end?: string }
export interface Extracted {
  kind?: Kind;
  role_needed?: Role;
  specialty?: string;
  clinic_name?: string;
  contact_name?: string;
  state?: string;
  district?: string;
  area?: string;
  rate_amount_sen?: number;   // safe-integer sen; stored as bigint
  rate_unit?: RateUnit;
  rate_percent?: string;      // decimal string, numeric(5,2)
  rate_note?: string;
  slots: Slot[];
  requirements?: string;
  negotiable_only?: boolean;
}

export const REQUIRED: (keyof Extracted)[] = ["kind", "role_needed", "state", "rate"] as never;

/** "40" | "40.5" | "1,200" | "5k" → sen. Returns undefined when not a clean number. */
export function toSen(raw: string): number | undefined {
  let s = raw.trim().toLowerCase().replace(/,/g, "");
  let mult = 1n;
  if (s.endsWith("k")) { mult = 1000n; s = s.slice(0, -1); }
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return undefined;
  const whole = BigInt(m[1]);
  const frac = BigInt((m[2] ?? "").padEnd(2, "0") || "0");
  const sen = (whole * 100n + frac) * mult;
  return sen > 0n && sen <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(sen) : undefined;
}

export function formatRM(sen: number): string {
  const rm = Math.trunc(sen / 100), c = sen % 100;
  return "RM" + rm.toLocaleString("en-MY") + (c ? "." + String(c).padStart(2, "0") : "");
}

const UNIT_WORDS: [RegExp, RateUnit][] = [
  [/^(\/|per|an?|\s)*\s*(hr|hrs|hour|hours|h|jam|hourly)\b/i, "hour"],
  [/^(\/|per|an?|\s)*\s*(day|days|daily|hari)\b/i, "day"],
  [/^(\/|per|an?|\s)*\s*(session|sessions|sesi|slot)\b/i, "session"],
  [/^(\/|per|an?|\s)*\s*(month|mth|mo|monthly|bulan)\b/i, "month"],
];

export function extractRate(text: string): Pick<Extracted, "rate_amount_sen" | "rate_unit" | "rate_percent" | "rate_note" | "negotiable_only"> {
  const out: ReturnType<typeof extractRate> = {};
  const rm = /\bRM\s?(\d[\d,]*(?:\.\d{1,2})?k?)(?:\s?[-–~]\s?(?:RM\s?)?\d[\d,]*(?:\.\d{1,2})?k?)?/ig;
  let m: RegExpExecArray | null;
  while ((m = rm.exec(text))) {
    const sen = toSen(m[1]);
    if (!sen) continue;
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 14);
    let unit: RateUnit | undefined;
    for (const [re, u] of UNIT_WORDS) if (re.test(after)) { unit = u; break; }
    if (!unit) {
      const ctx = text.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30).toLowerCase();
      if (/salary|basic|gaji|monthly|per month|\/month/.test(ctx) || sen >= 200000) unit = "month";
      else if (sen <= 15000) unit = "hour";   // GP: bare RM60 = per hour; bare RM400 = per session/day (below)
      else unit = "day";
    }
    out.rate_amount_sen = sen; out.rate_unit = unit;
    break;
  }
  const pct = /(\d{1,2}(?:\.\d{1,2})?)\s?%/.exec(text);
  if (pct) out.rate_percent = Number(pct[1]) > 0 ? pct[1] : undefined;
  if (!out.rate_amount_sen && out.rate_percent) out.rate_unit = "percent";
  const notes: string[] = [];
  if (/whichever (is )?higher/i.test(text)) notes.push("whichever is higher");
  if (/\+\s*(comm|commission|incentive)/i.test(text)) notes.push("plus commission");
  if (/nego|negotiable|neg\b/i.test(text)) notes.push("negotiable");
  if (notes.length) out.rate_note = notes.join(", ");
  if (!out.rate_amount_sen && !out.rate_percent && /nego|negotiable|attractive|competitive/i.test(text)) out.negotiable_only = true;
  return out;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_RE = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

const iso = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
function validDate(y: number, m: number, d: number) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
/** Year inference: dates more than 60 days in the past roll to next year. */
function inferYear(m: number, d: number, ref: Date): number {
  const y = ref.getUTCFullYear();
  const cand = Date.UTC(y, m - 1, d);
  return cand < ref.getTime() - 60 * 86400e3 ? y + 1 : y;
}

export function extractDates(text: string, ref: Date): string[] {
  const t = text.toLowerCase();
  const found = new Set<string>();
  const add = (y: number, m: number, d: number) => { if (validDate(y, m, d)) found.add(iso(y, m, d)); };

  // "12-14 dec", "12, 13 & 20 december 2026", "12th dec", "12 & 13 dec"
  const groupRe = new RegExp(`((?:\\d{1,2}(?:st|nd|rd|th)?\\s*(?:,|&|and|-|–|to|\\s)\\s*)*\\d{1,2}(?:st|nd|rd|th)?)\\s*${MONTH_RE}(?:[ \\t,]*(20\\d{2}))?`, "g");
  let m: RegExpExecArray | null;
  while ((m = groupRe.exec(t))) {
    const mon = MONTHS.indexOf(m[2].slice(0, 3)) + 1;
    const part = m[1];
    const range = /(\d{1,2})(?:st|nd|rd|th)?\s*(?:-|–|to)\s*(\d{1,2})/.exec(part);
    const nums = range && part.replace(range[0], "").match(/\d{1,2}/g) === null
      ? Array.from({ length: Math.max(0, Math.min(31, +range[2]) - +range[1] + 1) }, (_, i) => +range[1] + i)
      : (part.match(/\d{1,2}/g) ?? []).map(Number);
    for (const d of nums.slice(0, 31)) add(m[3] ? +m[3] : inferYear(mon, d, ref), mon, d);
  }
  // "dec 12", "december 12th"
  const mdRe = new RegExp(`${MONTH_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s*(\\d{4}))?`, "g");
  while ((m = mdRe.exec(t))) {
    const mon = MONTHS.indexOf(m[1].slice(0, 3)) + 1;
    add(m[3] ? +m[3] : inferYear(mon, +m[2], ref), mon, +m[2]);
  }
  // numeric 12/12, 12/12/2026, 12-12-26, 12.12 (not times, not phone-like)
  const numRe = /(?<![\d:])(\d{1,2})[ \t]?([\/.\-])[ \t]?(\d{1,2})(?:[ \t]?[\/.\-][ \t]?(\d{2,4}))?(?![\d:%a-z]|\s?(?:am|pm))/g;
  while ((m = numRe.exec(t))) {
    const d = +m[1], mo = +m[3];
    if (mo < 1 || mo > 12 || d < 1) continue;
    if (m[2] === "-" && !m[4]) continue;   // "9-6 and 9-1" are hours; d-m needs a year (12-12-26)
    let y = m[4] ? +m[4] : inferYear(mo, d, ref);
    if (y < 100) y += 2000;
    add(y, mo, d);
  }
  // today / tomorrow / weekday names ("this sat", "saturday")
  const refDay = Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate());
  const push = (ms: number) => { const x = new Date(ms); add(x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate()); };
  if (/\b(today|hari ini|tdy)\b/.test(t)) push(refDay);
  if (/\b(tomorrow|tmr|tmrw|esok)\b/.test(t)) push(refDay + 86400e3);
  if (found.size === 0) {
    const wd = /\b(?:this\s+|next\s+)?(sun|mon|tue|wed|thu|fri|sat)(?:day|s|sday|nesday|rs|rsday|urday)?\b/g;   // not 'month', 'saturate'
    while ((m = wd.exec(t))) {
      const target = DAYS.indexOf(m[1]);
      let delta = (target - new Date(refDay).getUTCDay() + 7) % 7;
      if (m[0].startsWith("next")) delta += 7;
      push(refDay + delta * 86400e3);
    }
  }
  return [...found].sort();
}

function to24(h: number, min: number, ap?: string): string | undefined {
  if (ap === "pm" && h < 12) h += 12;
  if (ap === "am" && h === 12) h = 0;
  if (h > 23 || min > 59) return undefined;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

export function extractTime(text: string): { part: DayPart; start?: string; end?: string } {
  const t = text.toLowerCase()
    .replace(/(\d)\s*(?:pagi)\b/g, "$1am").replace(/(\d)\s*(?:tengahari|petang|ptg|malam)\b/g, "$1pm")   // BM: 11.30 pagi - 9 malam
    .replace(/\b(\d{1,2})(\d{2})\s*(am|pm)\b/g, "$1:$2$3");                                                // 930am → 9:30am
  const re = /(?<![a-z\d])(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\s*(?:-|–|to|until|till)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?(?!\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|\/))/g;
  const hhmm = /\b([01]\d|2[0-3])([0-5]\d)\s*(?:-|–|to)\s*([01]\d|2[0-3])([0-5]\d)\b/.exec(t);
  if (hhmm) return { part: "custom", start: `${hhmm[1]}:${hhmm[2]}`, end: `${hhmm[3]}:${hhmm[4]}` };
  const keyword = /\b(time|hours?|shift|from)\b/.test(t);
  const all = [...t.matchAll(re)];
  for (const m of [...all.filter((x) => x[3] || x[6]), ...all.filter((x) => !(x[3] || x[6]))]) {
    if (!(m[3] || m[6] || keyword)) continue;
    if (!(m[3] || m[6]) && (+m[1] > 12 || +m[4] > 12)) continue;   // "L2-15", "No. 3-17": not a shift
    const h1 = +m[1], h2 = +m[4];
    let ap1 = m[3], ap2 = m[6];
    if (!ap2 && !ap1) { ap1 = h1 >= 7 && h1 <= 11 ? "am" : "pm"; ap2 = h2 <= 11 && h2 > h1 ? (h2 >= 7 ? "am" : "pm") : "pm"; }
    if (!ap1) ap1 = h1 > (+h2) && ap2 === "pm" ? "am" : ap2;
    if (!ap2) ap2 = h2 < h1 ? "pm" : ap1;
    // "9:30PM - 6:30PM" / "11PM - 8PM" (both pm, start after end) is a typo for a morning start, not an overnight shift
    if (m[3] === "pm" && m[6] === "pm" && h1 !== 12 && h1 > h2) ap1 = "am";
    const start = to24(h1, +(m[2] ?? 0), ap1), end = to24(h2, +(m[5] ?? 0), ap2);
    if (start && end) return { part: "custom", start, end };
  }
  if (/full\s?day|whole day|sehari/.test(t)) return { part: "full_day" };
  if (/morning|pagi/.test(t)) return { part: "morning" };
  if (/afternoon|petang/.test(t)) return { part: "afternoon" };
  if (/evening|night|malam/.test(t)) return { part: "evening" };
  return { part: "custom" };
}

const MA_RE = /\b(medical assistants?|assistant medical officers?|AMOs?|pembantu perubatan|penolong pegawai perubatan|PPP|MA)\b/;
const MA_RE_I = /\b(medical assistants?|assistant medical officers?|pembantu perubatan|penolong pegawai perubatan)\b/i;
const CA_RE = /\b(clinic assistants?|pembantu klinik|klinik assistants?|front ?desk|receptionists?|kerani klinik|penyambut tetamu)\b/i;
const DOCTOR_RE = /\b(doctors?|medical officers?|MO|GP|general practitioners?|family medicine|specialists?|locum dr|dr\.? locum|doktor|resident doctors?)\b/i;
const SPECIALTIES = ["family medicine", "paediatrician", "o&g", "obstetrician", "aesthetic", "dermatologist", "psychiatrist", "radiologist", "anaesthetist", "emergency physician"];

const isMa = (t: string) => MA_RE.test(t) || MA_RE_I.test(t);
export function extractRole(text: string): Role | undefined {
  const first = text.split("\n").slice(0, 3).join(" ");
  for (const t of [first, text]) {
    const m = isMa(t), c = CA_RE.test(t), d = DOCTOR_RE.test(t.replace(MA_RE_I, " ").replace(/\bassistant medical officers?\b/gi, " "));
    if (m && !c && !d) return "ma";
    if (c && !m && !d) return "ca";
    if (d && !m && !c) return "doctor";
  }
  if (DOCTOR_RE.test(first)) return "doctor";
  if (/\bdr\b|\bapc\b/i.test(text) && /locum/i.test(text)) return "doctor";
  return undefined;
}

export function extractKind(text: string): Kind | undefined {
  const t = text.toLowerCase();
  if (/\b(i am|i'm|im)\s+(available|free)|\bavailable (for|on) locum|\blooking for locum (slot|job|shift)s?\b|\bseeking locum\b|\blocum available\b/.test(t)) return "available";
  if (/\blocum\b/.test(t)) return "locum_vacancy";
  if (/\b(full[- ]?time|part[- ]?time|permanent|hiring|vacanc(y|ies)|position|career|join our team|we are hiring|basic salary|kerja kosong|jawatan kosong|gaji|tetap)\b/.test(t)) return "permanent";
  return undefined;
}

export function extractClinic(text: string): string | undefined {
  const label = /(?:(?:clinic|klinik)(?:\s+name|\s+nama)?|nama\s+klinik|location|venue|at)\s*[:\-]\s*([^\n,|]{2,60})/i.exec(text);   // any name after a Clinic label is accepted (owner 8 Dec)
  const malay = /((?:[Pp]oliklinik|POLIKLINIK|[Kk]linik|KLINIK|[Pp]usat [Pp]erubatan|PUSAT PERUBATAN|\bKP(?= [A-Z]))(?:[ \t]+(?:[Pp]erubatan|PERUBATAN|[Kk]esihatan|KESIHATAN))?[ \t]+(?=[A-Z0-9&])[A-Za-z0-9&'.\- ]{2,40})/.exec(text.replace(/(perubatan|kesihatan|klinik)[ \t]*\n[ \t]*/gi, "$1 "));
  const named = malay ?? /((?<![A-Za-z])(?!(?:Locum|Urgent|Hiring|Need|Looking)\b)[A-Z][A-Za-z0-9&'.\-]*(?:[ \t]+[A-Z][A-Za-z0-9&'.\-]*){0,4}[ \t]+(?:(?:Medical|MEDICAL)(?:[ \t]+(?:Clinic|Centre|Center|Care|Studio|Group|Specialist|CLINIC|CARE))?|Medicine|Smiles?(?: Studio)?))\b(?![ \t]+(?:Surgery|Assistant|Nurse))/.exec(text);
  // "Location: Bandar Dato Onn" is a place, not a clinic: a label value must name a clinic
  const lab = label && (/^(clinic|klinik|nama\s+klinik)/i.test(label[0]) || /klinik|clinic|medical|perubatan|doctor/i.test(label[1])) ? label[1] : undefined;
  const loose = /\b([A-Z][A-Za-z]+(?:MEDICAL|Medical))\s+(?:KLINIK|Klinik|CLINIC|Clinic)(?:\s+[A-Z][A-Za-z]+){0,4}/.exec(text);   // "UNIMED KLINIK BANDAR SERI PUTRA"
  const explicit = label && /^(clinic|klinik|nama\s+klinik)/i.test(label[0]) ? label[1].trim() : undefined;
  const pick = explicit ?? named?.[1] ?? lab ?? loose?.[0];
  if (!pick) return undefined;
  return pick.replace(/^KP\s+/i, "Klinik ").replace(/\s+(?:is|at|in|@|looking|needs?|hiring|urgently).*$/i, "").trim().slice(0, 60);
}

export function extractContact(text: string): string | undefined {
  const m = /(?<![\d:])\b(?:contact|pic|ask for|call|whatsapp|wa|text|pm|dm|reach|name(?=[ \t]*:))\b[ \t]*(?:person|name)?[ \t]*[:\-]?[ \t]*\s*((?:dr\.?|cik|puan|pn\.?|en\.?|encik|mr\.?|ms\.?|mrs\.?|mdm\.?)[ \t]*[A-Za-z][A-Za-z'\-]+(?:[ \t][A-Z][A-Za-z'\-]+)?|[A-Z][a-z]+(?:[ \t][A-Z][a-z]+)?)/i.exec(text);
  if (!m) return undefined;
  const name = m[1].trim();
  if (/^(me|us|now|for|at|the|admin|whatsapp)$/i.test(name)) return undefined;
  return name.replace(/\b(dr|cik|puan|pn|en|encik|mr|ms|mrs|mdm)\.?\s*/i, (x) => x.trim().replace(/\.$/, "").replace(/^\w/, (c) => c.toUpperCase()) + " ").slice(0, 40);
}

const NOTE_KEY: Record<string, RegExp> = { Valid: /apc/i, Female: /female|lad(y|ies)|women/i, Male: /\bmale\b|\bmen\b/i, Preferably: /single|married/i };
/** Card notes the poster asked for (D-30/31): APC, gender and marital preferences are shown, never rejected. */
function preferenceNotes(t: string): string[] {
  const n: string[] = [];
  if (/\bvalid\s+apc\b|\bapc\s+(?:required|needed|valid)\b/i.test(t)) n.push("Valid APC required");
  const g = /\b(female|male|lady|ladies|women|men)\s*(only|preferred)\b|\bprefer(?:ably|red)?\s+(female|male|lady|ladies)\b/i.exec(t);
  if (g) {
    const who = /fe|lad|wom/i.test(g[1] ?? g[3]) ? "Female" : "Male";
    n.push(`${who} ${/only/i.test(g[2] ?? "") ? "only" : "preferred"}`);
  }
  if (/\bprefer(?:ably|red|able)?\s+single\b|\bsingle\s+(?:preferred|only)\b|\b(?:unmarried|not married)\b/i.test(t)) n.push("Preferably single");
  return n;
}

export function extract(raw: string, ref = new Date()): Extracted {
  const text = raw.replace(/[*_~`]+/g, " ");   // WhatsApp formatting: *_LOCUM DOCTOR_*
  // APC / licence expiry lines are not work dates (template "APC valid until: …")
  // address lines (road numbers "Jalan Camar 4/5A", postcodes) are not work dates either
  const dates = extractDates(text.replace(/^.*\b(apc\s*(?:valid\s*)?(?:until|till|exp\w*|:)|expir\w*|valid until|sah sehingga)\b.*$/gim, "")
    .replace(/^.*(\b(jalan|jln|lorong|lrg|persiaran|lebuh|seksyen|lot|level|tingkat)\b|\b\d{5}\b).*$/gim, ""), ref);
  const time = extractTime(text);
  const place = findPlace(text);
  const kind = extractKind(text);
  const spec = SPECIALTIES.find((s) => text.toLowerCase().includes(s));
  const req = /(?:requirements?|must|prefer(?:ably|red|able)?\b)\s*[:\-]?\s*([^\n]{3,200})/i.exec(text)?.[1];
  return {
    kind,
    role_needed: extractRole(text),
    specialty: spec ? spec.replace(/^\w/, (c) => c.toUpperCase()) : undefined,
    clinic_name: extractClinic(text),
    contact_name: extractContact(text),
    ...place,
    ...extractRate(text),
    slots: dates.slice(0, 31).map((date) => ({ date, ...time })),
    requirements: [req?.trim(), ...preferenceNotes(text).filter((n) => !NOTE_KEY[n.split(" ")[0]]?.test(req ?? ""))]
      .filter(Boolean).join(" · ") || undefined,
  };
}

/** Fields the poster must still supply before the card can go live. */
export function missingFields(x: Extracted): string[] {
  const miss: string[] = [];
  if (!x.role_needed) miss.push("role");
  if (!x.kind) miss.push("kind");
  if (!x.state) miss.push("state");
  if (!x.rate_amount_sen && !x.rate_percent) miss.push("rate");
  if (x.kind === "locum_vacancy" && x.slots.length === 0) miss.push("date");
  if (x.kind !== "available" && !x.clinic_name) miss.push("clinic");
  return miss;
}
