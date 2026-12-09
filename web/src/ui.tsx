import { useEffect, useState, type ReactNode } from "react";
import { api, type Listing, type Region } from "./api";
import { KIND, ROLE, place, rate, slot, ago } from "./format";

export function useRoute(): [string, (to: string) => void] {
  const get = () => location.hash.replace(/^#/, "") || "/jobs";
  const [r, setR] = useState(get());
  useEffect(() => {
    const on = () => { setR(get()); window.scrollTo(0, 0); };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return [r, (to: string) => { location.hash = to; }];
}

let regionCache: Promise<Region[]> | null = null;
export function useRegions() {
  const [r, setR] = useState<Region[]>([]);
  useEffect(() => { (regionCache ??= api<Region[]>("/regions")).then(setR).catch(() => { regionCache = null; }); }, []);
  return { states: r.filter((x) => x.level === 1), districts: (stateId?: number | string) => r.filter((x) => x.level === 2 && x.parent_id === Number(stateId)), all: r };
}

export function Chip({ on, children, onClick }: { on: boolean; children: ReactNode; onClick: () => void }) {
  return <button type="button" className={`chip ${on ? "on" : ""}`} aria-pressed={on} onClick={onClick}>{children}</button>;
}

export function Badge({ status }: { status: string }) {
  const map: Record<string, string> = { open: "Open", filled: "Filled", expired: "Expired", cancelled: "Cancelled", pending_review: "In review",
    draft: "Draft", applied: "Applied", shortlisted: "Shortlisted", accepted: "Accepted", declined: "Declined", withdrawn: "Withdrawn", completed: "Completed" };
  return <span className={`badge b-${status}`}>{map[status] ?? status}</span>;
}

export function JobCard({ l, onOpen }: { l: Listing; onOpen: () => void }) {
  return (
    <article className="card job" onClick={onOpen} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && onOpen()}>
      <div className="job-top">
        <span className={`tag t-${l.role_needed}`}>{ROLE[l.role_needed]} · {KIND[l.kind]}</span>
        {l.status !== "open" ? <Badge status={l.status} /> : <span className="muted small">{ago(l.posted_at)}</span>}
      </div>
      <h3>{l.kind === "available" ? (l.contact_name ?? "Locum available") : (l.clinic_name ?? "Clinic")}{(l.clinic_verified || (l.kind === "available" && l.poster_verified)) && <span className="ok" title="Verified"> ✓</span>}</h3>
      <p className="rate">{rate(l)}</p>
      <p className="muted">📍 {place(l) || "Location TBC"}</p>
      {l.slots?.length > 0 && (() => {   // show the next upcoming date, not one that has already passed
        const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
        const up = l.slots.filter((x) => x.date >= today);
        const list = up.length ? up : l.slots;
        return <p className="muted">📅 {slot(list[0])}{list.length > 1 ? ` +${list.length - 1} more` : (l.slot_count ?? 0) > 1 ? ` · 1 of ${l.slot_count} dates` : ""}</p>;
      })()}
      {l.kind === "permanent" && !l.slots?.length && <p className="muted">📅 Permanent / part-time</p>}
      <p className="ref">{l.ref}{l.rating_count ? ` · ⭐ ${Number(l.rating_avg).toFixed(1)} (${l.rating_count})` : ""}</p>
    </article>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small className="muted">{hint}</small>}</label>;
}

export function Empty({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
  return <div className="empty"><div className="big">{icon}</div><h3>{title}</h3>{children}</div>;
}

export function Notice({ kind = "info", children }: { kind?: "info" | "error" | "ok"; children: ReactNode }) {
  return <div className={`notice n-${kind}`} role={kind === "error" ? "alert" : "status"}>{children}</div>;
}
