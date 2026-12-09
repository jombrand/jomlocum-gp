// Listing / event → Telegram card (HTML parse mode). Format spec: docs/posting-rules.md §D.
// Status line is edited in place, never reposted (D-8).
import { formatRM } from "./extract.ts";
import { hashtag } from "./geo.ts";

export interface CardListing {
  ref: string;
  kind: "locum_vacancy" | "permanent" | "available";
  role_needed: "doctor" | "ca" | "ma";
  status: "open" | "filled" | "expired" | "cancelled" | "pending_review" | "draft" | "rejected";
  specialty?: string | null;
  clinic_name?: string | null;
  clinic_verified?: boolean | null;
  poster_verified?: boolean | null;
  contact_name?: string | null;
  state?: string | null;
  district?: string | null;
  area?: string | null;
  rate_amount_sen?: number | string | null;
  rate_unit?: string | null;
  rate_percent?: string | null;
  rate_note?: string | null;
  requirements?: string | null;
  notes?: string | null;
  slots: { date: string; part: string; start?: string | null; end?: string | null }[];
  rating_avg?: string | number | null;
  rating_count?: number | null;
}

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const HEAD: Record<string, string> = {
  "locum_vacancy:doctor": "🩺 DOCTOR LOCUM",
  "locum_vacancy:ma": "💉 MEDICAL ASSISTANT LOCUM",
  "locum_vacancy:ca": "🧑‍⚕️ CLINIC ASSISTANT LOCUM",
  "permanent:doctor": "💼 HIRING DOCTOR",
  "permanent:ma": "💼 HIRING MEDICAL ASSISTANT",
  "permanent:ca": "💼 HIRING CLINIC ASSISTANT",
  "available:doctor": "🙋 AVAILABLE TO WORK · DOCTOR",
  "available:ma": "🙋 AVAILABLE TO WORK · MEDICAL ASSISTANT",
  "available:ca": "🙋 AVAILABLE TO WORK · CLINIC ASSISTANT",
};
const STATUS: Record<string, string> = {
  open: "🟢 OPEN", filled: "🔴 FILLED", expired: "⚫ EXPIRED", cancelled: "⚪ CANCELLED",
  pending_review: "🟡 IN REVIEW", draft: "🟡 DRAFT", rejected: "⛔ REJECTED",
};
const PART: Record<string, string> = { morning: "Morning", afternoon: "Afternoon", evening: "Evening", full_day: "Full day", custom: "" };
const UNIT: Record<string, string> = { hour: "/hr", day: "/day", session: "/session", month: "/month", percent: "" };
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${WD[dt.getUTCDay()]} ${d} ${MO[m - 1]} ${y}`;
}
export function fmtTime(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const ap = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${ap}`;
}
export function fmtSlot(s: CardListing["slots"][number]): string {
  const when = s.start && s.end ? `${fmtTime(s.start)}–${fmtTime(s.end)}` : PART[s.part] || "Time to confirm";
  return `${fmtDate(s.date)} · ${when}`;
}

export function fmtRate(l: Pick<CardListing, "rate_amount_sen" | "rate_unit" | "rate_percent" | "rate_note">): string {
  const parts: string[] = [];
  if (l.rate_amount_sen != null) parts.push(formatRM(Number(l.rate_amount_sen)) + (UNIT[l.rate_unit ?? ""] ?? ""));
  if (l.rate_percent) parts.push(`${Number(l.rate_percent)}%`);
  let s = parts.join(" or ");
  if (l.rate_note) s += ` (${l.rate_note})`;
  return s || "To be confirmed";
}

export function place(l: Pick<CardListing, "area" | "district" | "state">): string {
  const xs = [l.area, l.district, l.state].filter((x, i, a) => x && a.indexOf(x) === i) as string[];
  return xs.join(", ");
}

export function hashtags(l: CardListing): string {
  const tags = new Set<string>();
  tags.add(l.kind === "locum_vacancy" ? "#locum" : l.kind === "permanent" ? "#hiring" : "#available");
  tags.add(l.role_needed === "doctor" ? "#doctor" : "#ca");
  if (l.state) tags.add(hashtag(l.state));
  if (l.district && l.district !== l.state) tags.add(hashtag(l.district));
  if (l.specialty) tags.add(hashtag(l.specialty));
  const months = new Set(l.slots.map((s) => MO[+s.date.slice(5, 7) - 1].toLowerCase() + s.date.slice(0, 4)));
  for (const m of [...months].slice(0, 3)) tags.add("#" + m);
  tags.add("#" + l.ref.toLowerCase());
  return [...tags].join(" ");
}

export function renderCard(l: CardListing): string {
  const lines: string[] = [];
  lines.push(`<b>${HEAD[`${l.kind}:${l.role_needed}`]}</b> · <code>${l.ref}</code>`);
  lines.push(`<b>${STATUS[l.status] ?? l.status.toUpperCase()}</b>`);
  lines.push("");
  if (l.kind !== "available") {
    const v = l.clinic_verified ? " ✅" : "";
    lines.push(`🏥 ${esc(l.clinic_name ?? "Clinic name on request")}${v}`);
  } else {
    lines.push(`👤 ${esc(l.contact_name ?? "Locum")}${l.poster_verified ? " ✅ APC verified" : ""}`);
  }
  if (l.specialty) lines.push(`🎓 ${esc(l.specialty)}`);
  lines.push(`📍 ${esc(place(l) || "Location to confirm")}`);
  if (l.slots.length) {
    const shown = l.slots.slice(0, 6).map(fmtSlot);
    lines.push(`📅 ${shown[0]}`);
    for (const s of shown.slice(1)) lines.push(`      ${s}`);
    if (l.slots.length > 6) lines.push(`      +${l.slots.length - 6} more dates`);
  } else if (l.kind === "permanent") {
    lines.push("📅 Permanent / part-time");
  }
  lines.push(`💰 ${esc(fmtRate(l))}`);
  if (l.kind !== "available" && l.contact_name) lines.push(`👤 Contact: ${esc(l.contact_name)}`);
  if (l.requirements) lines.push(`📋 ${esc(l.requirements)}`);
  if (l.notes) lines.push(`📝 ${esc(l.notes)}`);
  if (l.rating_count && Number(l.rating_count) > 0) lines.push(`⭐ ${Number(l.rating_avg).toFixed(1)} (${l.rating_count} reviews)`);
  lines.push("");
  lines.push(hashtags(l));
  return lines.join("\n");
}

/** Inline keyboard under the card. Apply goes through the bot relay (Phase B: no phone numbers on cards). */
export function cardKeyboard(l: Pick<CardListing, "ref" | "status" | "kind"> & { role_needed?: string }, botUsername: string, webUrl: string) {
  // web list opens pre-filtered to the same role + type as the card (Telegram → web continuity)
  const more = `${webUrl}/#/jobs?${l.role_needed ? `role=${l.role_needed}&` : ""}kind=${l.kind}`;
  if (l.status !== "open") return { inline_keyboard: [[{ text: "🔎 See open jobs", url: more }]] };
  const label = l.kind === "available" ? "📩 Contact this locum" : "✋ Apply";
  return {
    inline_keyboard: [[
      { text: label, url: `https://t.me/${botUsername}?start=apply_${l.ref}` },
      { text: "🔎 More jobs", url: more },
    ]],
  };
}

/** Topic routing (D-26/D-27): V → Find Doctor/Clinic Assistant Locum Jobs · A → View Locum Listings · P → View Hiring Listings. Posting topics: intake, hiring_post. */
export function topicKey(l: Pick<CardListing, "kind" | "role_needed">): "doctor" | "ca" | "ma" | "hiring" | "locums" {
  if (l.kind === "permanent") return "hiring";      // 📋 View Hiring Listings
  if (l.kind === "available") return "locums";      // 🙋 View Locum Listings (locums offering themselves)
  return l.role_needed === "doctor" ? "doctor" : "ca";
}

export interface CardEvent {
  ref: string; title: string; organiser_name: string; starts_at: string; ends_at?: string | null;
  is_online: boolean; venue?: string | null; state?: string | null; url?: string | null;
  fee_sen?: number | string | null; cpd_points?: string | number | null; description?: string | null; status?: string;
}

function fmtMYT(ts: string): string {
  const d = new Date(new Date(ts).getTime() + 8 * 3600e3);
  const iso = d.toISOString();
  return `${fmtDate(iso.slice(0, 10))} · ${fmtTime(iso.slice(11, 16))}`;
}

export function renderEvent(e: CardEvent): string {
  const lines = [`<b>📅 MEDICAL EVENT</b> · <code>${e.ref}</code>`];
  if (e.status === "cancelled") lines.push("<b>⚪ CANCELLED</b>");
  lines.push("", `<b>${esc(e.title)}</b>`, `🏢 ${esc(e.organiser_name)}`, `🗓 ${fmtMYT(e.starts_at)}`);
  lines.push(e.is_online ? "💻 Online" : `📍 ${esc([e.venue, e.state].filter(Boolean).join(", ") || "Venue to confirm")}`);
  lines.push(`🎟 ${e.fee_sen == null ? "Fee to confirm" : Number(e.fee_sen) === 0 ? "Free" : formatRM(Number(e.fee_sen))}`);
  if (e.cpd_points) lines.push(`🎓 ${Number(e.cpd_points)} CPD points`);
  if (e.description) lines.push("", esc(e.description));
  if (e.url) lines.push("", `🔗 ${esc(e.url)}`);
  lines.push("", `#event ${e.state ? hashtag(e.state) : "#online"} #${e.ref.toLowerCase()}`);
  return lines.join("\n");
}

/** Pinned "Upcoming events" calendar message in the Events topic, refreshed by cron. */
export function renderCalendar(events: CardEvent[], webUrl: string): string {
  const lines = ["<b>🗓 UPCOMING MEDICAL EVENTS · next 60 days</b>", ""];
  if (!events.length) lines.push("No upcoming events yet.");
  let month = "";
  for (const e of events.slice(0, 25)) {
    const d = new Date(new Date(e.starts_at).getTime() + 8 * 3600e3).toISOString();
    const m = `${MO[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
    if (m !== month) { lines.push(`<b>${m}</b>`); month = m; }
    lines.push(`• ${+d.slice(8, 10)} ${MO[+d.slice(5, 7) - 1]} – ${esc(e.title)} (${e.is_online ? "Online" : esc(e.state ?? "TBC")}) <code>${e.ref}</code>`);
  }
  lines.push("", `Full calendar: ${webUrl}/#/events`, "Submit an event: tap /event in the bot.");
  return lines.join("\n");
}
