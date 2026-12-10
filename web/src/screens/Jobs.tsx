import { useEffect, useState } from "react";
import { api, GROUP, type Listing } from "../api";
import { Chip, JobCard, Empty, Notice, useRegions } from "../ui";
import type { Session } from "../App";

type F = { role: string; kinds: string[]; state: string; district: string; from: string; sort: string; q: string };
const KEY = "jl_filters";
const KINDS = ["locum_vacancy", "permanent", "available"];
const initial = (me: Session["me"]): F => {
  // deep link from a Telegram card: #/jobs?role=ca&kind=permanent wins over saved filters
  const q = new URLSearchParams(location.hash.split("?")[1] ?? "");
  const fromLink = (base: F): F => ({ ...base,
    ...(["doctor", "ca", "ma"].includes(q.get("role") ?? "") ? { role: q.get("role")! } : {}),
    ...(KINDS.includes(q.get("kind") ?? "") ? { kinds: [q.get("kind")!] } : {}) });
  const linked = q.has("role") || q.has("kind");   // from a Telegram card: clean slate (no saved state/date filters)
  try { const saved = JSON.parse(localStorage.getItem(KEY) ?? ""); if (saved && !linked) return saved; } catch { /* first visit */ }
  return fromLink({ role: ["doctor", "ca", "ma"].includes(me?.role ?? "") ? me!.role! : "", kinds: ["locum_vacancy", "permanent"], state: me?.home_region_id && !linked ? String(me.home_region_id) : "", district: "", from: "", sort: "date", q: "" });
};

export default function Jobs({ s }: { s: Session }) {
  const [f, setF] = useState<F>(() => initial(s.me));
  const [rows, setRows] = useState<Listing[]>([]);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState("");
  const { states, districts } = useRegions();
  const set = (p: Partial<F>) => setF((x) => ({ ...x, ...p }));

  const qs = (offset: number) => {
    const p = new URLSearchParams({ sort: f.sort, limit: "20", offset: String(offset) });
    if (f.role) p.set("role", f.role);
    if (f.kinds.length) p.set("kinds", f.kinds.join(","));
    if (f.district) p.set("districts", f.district); else if (f.state) p.set("states", f.state);
    if (f.from) p.set("from", f.from);
    if (f.q.trim()) p.set("q", f.q.trim());
    return p.toString();
  };
  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(f));
    setBusy(true); setErr("");
    const t = setTimeout(() => api<Listing[]>(`/listings?${qs(0)}`)
      .then((r) => { setRows(r); setMore(r.length === 20); }).catch((e) => setErr(e.message)).finally(() => setBusy(false)), 200);
    return () => clearTimeout(t);
  }, [f]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadMore = async () => {
    const r = await api<Listing[]>(`/listings?${qs(rows.length)}`);
    setRows((x) => [...x, ...r]); setMore(r.length === 20);
  };
  const toggleKind = (k: string) => set({ kinds: f.kinds.includes(k) ? f.kinds.filter((x) => x !== k) : [...f.kinds, k] });

  return (
    <>
      <section className="hero">
        <h1>Medical locums & jobs across Malaysia</h1>
        <p>Every listing from <a href={`https://t.me/${GROUP}`}>@{GROUP}</a>, sorted and searchable. Free for doctors, medical assistants, clinic assistants and clinics.</p>
        <p className="small muted">🦷 Dental jobs? Visit <a href="https://dental.locumjom.com">Dental LocumJom</a> (<a href="https://t.me/malaysiadental">@malaysiadental</a>).</p>
      </section>

      <section className="filters card" aria-label="Filters">
        <div className="row chips">
          <Chip on={f.role === "doctor"} onClick={() => set({ role: f.role === "doctor" ? "" : "doctor" })}>🩺 Doctor</Chip>
          <Chip on={f.role === "ma"} onClick={() => set({ role: f.role === "ma" ? "" : "ma" })}>💉 MA</Chip>
          <Chip on={f.role === "ca"} onClick={() => set({ role: f.role === "ca" ? "" : "ca" })}>🧑‍⚕️ Clinic Assistant</Chip>
          <span className="sep" />
          <Chip on={f.kinds.includes("locum_vacancy")} onClick={() => toggleKind("locum_vacancy")}>Locum</Chip>
          <Chip on={f.kinds.includes("permanent")} onClick={() => toggleKind("permanent")}>Hiring</Chip>
          <Chip on={f.kinds.includes("available")} onClick={() => toggleKind("available")}>Available locums</Chip>
        </div>
        <div className="grid3">
          <select aria-label="State" value={f.state} onChange={(e) => set({ state: e.target.value, district: "" })}>
            <option value="">All states</option>
            {states.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
          <select aria-label="District" value={f.district} disabled={!f.state || districts(f.state).length < 2} onChange={(e) => set({ district: e.target.value })}>
            <option value="">All districts</option>
            {districts(f.state).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
          <select aria-label="Sort" value={f.sort} onChange={(e) => set({ sort: e.target.value })}>
            <option value="date">Soonest date</option>
            <option value="newest">Newest</option>
            <option value="rate">Highest RM rate</option>
          </select>
        </div>
        <div className="grid2">
          <input type="date" aria-label="From date" value={f.from} onChange={(e) => set({ from: e.target.value })} />
          <input type="search" placeholder="Clinic, area or specialty" aria-label="Search" value={f.q} onChange={(e) => set({ q: e.target.value })} />
        </div>
      </section>

      {err && <Notice kind="error">{err}</Notice>}
      {busy ? <div className="spinner" aria-label="Loading" /> : rows.length === 0 ? (
        <Empty icon="🔍" title="No open jobs match these filters">
          <p className="muted">Widen the area, or let us DM you when one is posted.</p>
          <a className="btn" href="#/alerts">🔔 Create a job alert</a>
        </Empty>
      ) : (
        <>
          <p className="muted small count">{rows.length}{more ? "+" : ""} {rows.length === 1 && !more ? "job" : "jobs"}</p>
          <div className="list">{rows.map((l) => <JobCard key={`${l.ref}-${l.slot_date ?? ""}`} l={l} onOpen={() => (location.hash = `/job/${l.ref}${l.slot_date ? `/${l.slot_date}` : ""}`)} />)}</div>
          {more && <button className="btn ghost wide" onClick={loadMore}>Load more</button>}
        </>
      )}
    </>
  );
}
