import { useEffect, useState } from "react";
import { api } from "../api";
import { Chip, Empty, Field, Notice, useRegions } from "../ui";
import { rm, toSen } from "../format";
import type { Session } from "../App";

export default function Alerts({ s }: { s: Session }) {
  const { states, districts, all } = useRegions();
  const [rows, setRows] = useState<any[] | null>(null);
  const [err, setErr] = useState("");
  const [f, setF] = useState({ role: s.me!.role === "ca" || s.me!.role === "ma" ? s.me!.role : "doctor", state: s.me!.home_region_id ? String(s.me!.home_region_id) : "", district: "",
    kinds: ["locum_vacancy", "permanent"], min: "" });
  const load = () => api<any[]>("/alerts").then(setRows).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const name = (id: number) => all.find((r) => r.id === id)?.name ?? "";

  const add = async () => {
    setErr("");
    if (f.min && toSen(f.min) === null) return setErr("Minimum rate must be a number.");
    try {
      await api("/alerts", { method: "POST", body: { role_needed: f.role, kinds: f.kinds, state_ids: f.state ? [Number(f.state)] : [],
        district_ids: f.district ? [Number(f.district)] : [], min_rate_rm: f.min || null } });
      await load();
    } catch (e) { setErr((e as Error).message); }
  };
  const del = async (id: string) => { await api(`/alerts/${id}`, { method: "DELETE" }); await load(); };
  const toggle = (k: string) => setF({ ...f, kinds: f.kinds.includes(k) ? f.kinds.filter((x) => x !== k) : [...f.kinds, k] });

  return (
    <>
      <section className="card">
        <h2>🔔 Job alerts</h2>
        <p className="muted">We DM you in Telegram when a matching job is posted (max 5 a day).</p>
        {rows === null ? <div className="spinner" /> : rows.length === 0 ? <Empty icon="🔕" title="No alerts yet" /> : (
          <ul className="plain alerts">
            {rows.map((a) => (
              <li key={a.id}>
                <span>{a.role_needed === "doctor" ? "🩺 Doctor" : a.role_needed === "ma" ? "💉 Medical Assistant" : "🧑‍⚕️ Clinic Assistant"} · {a.district_ids.length ? a.district_ids.map(name).join(", ") : a.state_ids.length ? a.state_ids.map(name).join(", ") : "Anywhere"}
                  {a.min_rate_sen ? ` · from ${rm(Number(a.min_rate_sen))}` : ""} · {a.kinds.map((k: string) => ({ locum_vacancy: "locum", permanent: "hiring", available: "available" } as any)[k]).join(", ")}</span>
                <button className="icon" aria-label="Delete alert" onClick={() => del(a.id)}>🗑</button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {rows && rows.length < 5 && (
        <section className="card form">
          <h3>Add an alert</h3>
          <div className="row chips"><Chip on={f.role === "doctor"} onClick={() => setF({ ...f, role: "doctor" })}>🩺 Doctor jobs</Chip><Chip on={f.role === "ma"} onClick={() => setF({ ...f, role: "ma" })}>💉 MA jobs</Chip><Chip on={f.role === "ca"} onClick={() => setF({ ...f, role: "ca" })}>🧑‍⚕️ Clinic Assistant jobs</Chip></div>
          <div className="row chips"><Chip on={f.kinds.includes("locum_vacancy")} onClick={() => toggle("locum_vacancy")}>Locum</Chip><Chip on={f.kinds.includes("permanent")} onClick={() => toggle("permanent")}>Hiring</Chip>
            {s.me!.role === "clinic" && <Chip on={f.kinds.includes("available")} onClick={() => toggle("available")}>Available locums</Chip>}</div>
          <div className="grid2">
            <Field label="State"><select value={f.state} onChange={(e) => setF({ ...f, state: e.target.value, district: "" })}><option value="">Anywhere in Malaysia</option>{states.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
            <Field label="District"><select value={f.district} disabled={!f.state} onChange={(e) => setF({ ...f, district: e.target.value })}><option value="">Whole state</option>{districts(f.state).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
          </div>
          <Field label="Only jobs paying at least (RM, optional)" hint="Your own filter. Jobs with a % rate are always included."><input inputMode="decimal" value={f.min} onChange={(e) => setF({ ...f, min: e.target.value })} /></Field>
          {err && <Notice kind="error">{err}</Notice>}
          <button className="btn wide" onClick={add}>Save alert</button>
        </section>
      )}
    </>
  );
}
