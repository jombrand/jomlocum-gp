import type { Listing, Slot } from "./api";

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const UNIT: Record<string, string> = { hour: "/hr", day: "/day", session: "/session", month: "/month", percent: "" };
const PART: Record<string, string> = { morning: "Morning", afternoon: "Afternoon", evening: "Evening", full_day: "Full day", custom: "" };

/** sen (integer) → "RM1,234.50". Integer maths only. */
export function rm(sen: number): string {
  const whole = Math.trunc(sen / 100), cents = Math.abs(sen % 100);
  return "RM" + whole.toLocaleString("en-MY") + (cents ? "." + String(cents).padStart(2, "0") : "");
}
/** "45.50" → 4550 sen without float error. */
export function toSen(input: string): number | null {
  const m = /^\s*(\d{1,7})(?:\.(\d{1,2}))?\s*$/.exec(input.replace(/,/g, ""));
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0") || 0);
}
export function rate(l: Pick<Listing, "rate_amount_sen" | "rate_unit" | "rate_percent" | "rate_note">): string {
  const p: string[] = [];
  if (l.rate_amount_sen != null) p.push(rm(Number(l.rate_amount_sen)) + (UNIT[l.rate_unit ?? ""] ?? ""));
  if (l.rate_percent) p.push(`${Number(l.rate_percent)}%`);
  return (p.join(" or ") || "Rate to confirm") + (l.rate_note ? ` (${l.rate_note})` : "");
}
export function date(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${WD[dt.getUTCDay()]} ${d} ${MO[m - 1]}`;
}
export function time(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}${m ? ":" + String(m).padStart(2, "0") : ""}${h >= 12 ? "pm" : "am"}`;
}
export function slot(s: Slot): string {
  return `${date(s.date)} · ${s.start && s.end ? `${time(s.start)}–${time(s.end)}` : PART[s.part] || "Time TBC"}`;
}
export function place(l: Pick<Listing, "area" | "district" | "state">): string {
  return [l.area, l.district, l.state].filter((x, i, a) => x && a.indexOf(x) === i).join(", ");
}
export const KIND: Record<string, string> = { locum_vacancy: "Locum", permanent: "Hiring", available: "Available" };
export const ROLE: Record<string, string> = { doctor: "Doctor", ma: "Medical Assistant", ca: "Clinic Assistant" };
export function ago(ts?: string): string {
  if (!ts) return "";
  const s = (Date.now() - new Date(ts).getTime()) / 1000;
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
export function dateTimeMYT(ts: string): string {
  const d = new Date(new Date(ts).getTime() + 8 * 3600e3).toISOString();
  return `${date(d.slice(0, 10))} ${d.slice(0, 4)} · ${time(d.slice(11, 16))}`;
}
