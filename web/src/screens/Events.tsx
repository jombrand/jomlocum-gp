import { useEffect, useState } from "react";
import { api } from "../api";
import { Empty, Field, Notice, useRegions } from "../ui";
import { dateTimeMYT, rm } from "../format";
import type { Session } from "../App";

export default function Events({ s, create }: { s: Session; create?: boolean }) {
  return create ? <NewEvent /> : <EventList s={s} />;
}

function EventList({ s }: { s: Session }) {
  const [rows, setRows] = useState<any[] | null>(null);
  useEffect(() => { api<any[]>("/events").then(setRows).catch(() => setRows([])); }, []);
  return (
    <>
      <section className="hero"><h1>📅 Medical events</h1><p>CPD courses, talks and exhibitions for the Malaysian medical community.</p>
        <a className="btn" href="#/events/new">{s.me ? "Submit an event" : "Sign in to submit an event"}</a></section>
      {rows === null ? <div className="spinner" /> : rows.length === 0 ? <Empty icon="🗓" title="No upcoming events yet" /> : (
        <div className="list">{rows.map((e) => (
          <article className="card" key={e.ref}>
            <p className="muted small">{dateTimeMYT(e.starts_at)} · <code>{e.ref}</code></p>
            <h3>{e.title}</h3>
            <p className="muted">🏢 {e.organiser_name} · {e.is_online ? "💻 Online" : `📍 ${[e.venue, e.state].filter(Boolean).join(", ")}`}</p>
            <p>{e.fee_sen == null ? "Fee TBC" : Number(e.fee_sen) === 0 ? "Free" : rm(Number(e.fee_sen))}{e.cpd_points ? ` · 🎓 ${Number(e.cpd_points)} CPD points` : ""}</p>
            {e.description && <p className="small">{e.description}</p>}
            {e.url && <a href={e.url} target="_blank" rel="noopener noreferrer nofollow">Details & registration →</a>}
          </article>
        ))}</div>
      )}
    </>
  );
}

function NewEvent() {
  const { states } = useRegions();
  const [f, setF] = useState({ title: "", organiser_name: "", starts_at: "", ends_at: "", is_online: false, venue: "", state_id: "", url: "", fee_rm: "", cpd_points: "", description: "" });
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const toUtc = (local: string) => local ? new Date(local + ":00+08:00").toISOString() : null;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr("");
    try {
      const r = await api("/events", { method: "POST", body: { ...f, starts_at: toUtc(f.starts_at), ends_at: toUtc(f.ends_at), state_id: Number(f.state_id) || null } });
      setOk(`Submitted as ${r.ref}. Our admin will review it shortly.`);
    } catch (e) { setErr((e as Error).message); }
  };
  if (ok) return <Notice kind="ok">{ok} <a href="#/events">Back to events</a></Notice>;
  return (
    <form className="card form" onSubmit={submit}>
      <h2>Submit a medical event</h2>
      <p className="muted small">Medical events only. Approved events appear here and in the 📅 Medical Events topic.</p>
      <Field label="Title"><input required maxLength={140} value={f.title} onChange={(e) => set({ title: e.target.value })} /></Field>
      <Field label="Organiser"><input required maxLength={80} value={f.organiser_name} onChange={(e) => set({ organiser_name: e.target.value })} /></Field>
      <div className="grid2">
        <Field label="Starts (Malaysia time)"><input required type="datetime-local" value={f.starts_at} onChange={(e) => set({ starts_at: e.target.value })} /></Field>
        <Field label="Ends (optional)"><input type="datetime-local" value={f.ends_at} onChange={(e) => set({ ends_at: e.target.value })} /></Field>
      </div>
      <label className="check"><input type="checkbox" checked={f.is_online} onChange={(e) => set({ is_online: e.target.checked })} /> Online event</label>
      {!f.is_online && <div className="grid2">
        <Field label="Venue"><input value={f.venue} onChange={(e) => set({ venue: e.target.value })} /></Field>
        <Field label="State"><select value={f.state_id} onChange={(e) => set({ state_id: e.target.value })}><option value="">Choose…</option>{states.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
      </div>}
      <div className="grid2">
        <Field label="Fee (RM, 0 = free)"><input inputMode="decimal" value={f.fee_rm} onChange={(e) => set({ fee_rm: e.target.value })} /></Field>
        <Field label="CPD points"><input inputMode="decimal" value={f.cpd_points} onChange={(e) => set({ cpd_points: e.target.value })} /></Field>
      </div>
      <Field label="Registration link"><input type="url" value={f.url} onChange={(e) => set({ url: e.target.value })} /></Field>
      <Field label="Description"><textarea rows={3} maxLength={800} value={f.description} onChange={(e) => set({ description: e.target.value })} /></Field>
      {err && <Notice kind="error">{err}</Notice>}
      <button className="btn wide">Submit for review</button>
    </form>
  );
}
