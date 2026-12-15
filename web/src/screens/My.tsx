import { useEffect, useState } from "react";
import { api } from "../api";
import { Badge, Chip, Empty, Notice } from "../ui";
import { KIND, ROLE, date, place, rate, slot } from "../format";
import type { Session } from "../App";

const SEG: Record<string, string> = { gp: "Doctor (GP)", specialist: "Specialist", locum_ca: "Clinic Assistant", locum_ma: "Medical Assistant", medical_student: "Medical student", houseman: "Houseman" };

export default function My({ s }: { s: Session }) {
  const poster = s.me!.role === "clinic" || s.me!.role === "doctor" || s.me!.role === "ca" || s.me!.role === "ma";
  const [tab, setTab] = useState<"posted" | "applied">(s.me!.role === "clinic" ? "posted" : "applied");
  return (
    <>
      <div className="row chips tabsbar">
        {poster && <Chip on={tab === "posted"} onClick={() => setTab("posted")}>My listings</Chip>}
        <Chip on={tab === "applied"} onClick={() => setTab("applied")}>My applications</Chip>
      </div>
      {tab === "posted" ? <Posted /> : <Applied />}
    </>
  );
}

function Stars({ onRate }: { onRate: (n: number, c: string) => Promise<void> }) {
  const [n, setN] = useState(0);
  const [c, setC] = useState("");
  return (
    <div className="review">
      <div className="stars" role="radiogroup" aria-label="Rating">{[1, 2, 3, 4, 5].map((i) =>
        <button key={i} type="button" role="radio" aria-checked={n === i} className={i <= n ? "on" : ""} onClick={() => setN(i)}>★</button>)}</div>
      {n > 0 && <><input placeholder="Optional comment (reviewed by admin before showing)" value={c} maxLength={300} onChange={(e) => setC(e.target.value)} />
        <button className="btn small" onClick={() => onRate(n, c)}>Submit review</button></>}
    </div>
  );
}

const REASONS = {
  poster: [["no_show", "🚫 No-show"], ["misrepresentation", "📝 False information (APC / experience)"], ["harassment", "😡 Rude or abusive"], ["other", "❓ Other"]],
  applicant: [["late_payment", "💸 Did not pay / paid late"], ["misrepresentation", "📢 False advertising (rate, hours, place)"], ["harassment", "😡 Rude or abusive"], ["other", "❓ Other"]],
};

/** D-58: private report to the admins. Admins review; the other person may be asked for their side. */
function Report({ appId, as, done }: { appId: string; as: "poster" | "applicant"; done: () => void }) {
  const [open, setOpen] = useState(false);
  const [cat, setCat] = useState("");
  const [text, setText] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const send = async () => {
    setErr("");
    try { const r = await api<{ ref: string }>(`/applications/${appId}/report`, { method: "POST", body: { category: cat, text } }); setMsg(`Report ${r.ref} sent privately to the admins.`); setOpen(false); done(); }
    catch (e) { setErr((e as Error).message); }
  };
  if (msg) return <Notice kind="ok">{msg}</Notice>;
  if (!open) return <button className="btn ghost small" onClick={() => setOpen(true)}>🚩 Report a problem</button>;
  return (
    <div className="review">
      <p className="muted small">Goes privately to the admins. Facts only, no patient details. Confirmed breaches may be published as a community notice.</p>
      <div className="row chips">{REASONS[as].map(([c, l]) => <Chip key={c} on={cat === c} onClick={() => setCat(c)}>{l}</Chip>)}</div>
      {cat && <><textarea placeholder="What happened? Dates, what was agreed, what went wrong." value={text} maxLength={1500} rows={4} onChange={(e) => setText(e.target.value)} />
        <button className="btn small" disabled={text.trim().length < 10} onClick={send}>Send report</button></>}
      <button className="btn ghost small" onClick={() => setOpen(false)}>Cancel</button>
      {err && <Notice kind="error">{err}</Notice>}
    </div>
  );
}

function Posted() {
  const [rows, setRows] = useState<any[] | null>(null);
  const [err, setErr] = useState("");
  const load = () => api<any[]>("/me/listings").then(setRows).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const act = async (fn: () => Promise<unknown>) => { setErr(""); try { await fn(); await load(); } catch (e) { setErr((e as Error).message); } };
  if (!rows) return <div className="spinner" aria-label="Loading" />;
  if (!rows.length) return <Empty icon="📭" title="No listings yet"><a className="btn" href="#/post">Post a listing</a></Empty>;
  return (
    <div className="list">
      {err && <Notice kind="error">{err}</Notice>}
      {rows.map((l) => (
        <section className="card" key={l.ref}>
          <div className="job-top"><span className={`tag t-${l.role_needed}`}>{ROLE[l.role_needed]} · {KIND[l.kind]}</span><Badge status={l.status} /></div>
          <h3><a href={`#/job/${l.ref}`}>{l.ref}</a> {l.clinic_name && `· ${l.clinic_name}`}</h3>
          <p className="muted small">{l.first_date ? `First date ${date(l.first_date)}` : ""}{l.status === "draft" && l.missing_fields?.length ? ` · Missing: ${l.missing_fields.join(", ")} (finish in the bot)` : ""}</p>
          {l.status === "open" && <div className="actions">
            <button className="btn small" onClick={() => act(() => api(`/listings/${l.ref}`, { method: "PATCH", body: { status: "filled" } }))}>🔴 Mark filled</button>
            <button className="btn ghost small" onClick={() => act(() => api(`/listings/${l.ref}`, { method: "PATCH", body: { status: "cancelled" } }))}>Cancel</button>
          </div>}
          <h4>Applicants ({l.applicants.length})</h4>
          <p className="muted small">⚠️ Details are self-declared. LocumJom does not verify applicants: check their MMC / APC yourself before engaging.</p>
          {l.applicants.length === 0 && <p className="muted small">No applicants yet. We DM matching locums who have alerts on.</p>}
          {l.applicants.map((a: any) => (
            <div className="applicant" key={a.id}>
              <div>
                <b>{a.name}</b> <Badge status={a.status} />{a.slot_date && <span className="muted small"> · 📅 for {date(a.slot_date)} only</span>}
                <p className="muted small">{[SEG[a.segment] ?? a.segment, a.specialty, a.years_experience != null && `${a.years_experience} yrs`, a.rating_count && `⭐ ${Number(a.rating_avg).toFixed(1)} (${a.rating_count})`].filter(Boolean).join(" · ")}</p>
                {(a.mdc_no || a.apc_no || a.ca_cert_no) && <p className="muted small">🔢 {[a.mdc_no && `MMC ${a.mdc_no}`, a.apc_no && `APC ${a.apc_no}`, a.ca_cert_no && `CA cert ${a.ca_cert_no}`].filter(Boolean).join(" · ")} (self-declared, not checked by LocumJom)</p>}
                {a.message && <p className="small">“{a.message}”</p>}
                {a.has_cv && <button className="btn ghost small" onClick={() => act(async () => { await api(`/applications/${a.id}/cv`, { method: "POST" }); alert("CV sent to your Telegram chat with the bot."); })}>📄 Send CV to my Telegram</button>}
                {a.phone && <p>📞 <a href={`tel:${a.phone}`}>{a.phone}</a> · <a href={`https://wa.me/${a.phone.replace(/\D/g, "")}`}>WhatsApp</a></p>}
              </div>
              {["applied", "shortlisted"].includes(a.status) && <div className="actions">
                <button className="btn small" onClick={() => act(() => api(`/applications/${a.id}`, { method: "PATCH", body: { status: "accepted" } }))}>Accept</button>
                {a.status === "applied" && <button className="btn ghost small" onClick={() => act(() => api(`/applications/${a.id}`, { method: "PATCH", body: { status: "shortlisted" } }))}>Shortlist</button>}
                <button className="btn ghost small" onClick={() => act(() => api(`/applications/${a.id}`, { method: "PATCH", body: { status: "declined" } }))}>Decline</button>
              </div>}
              {a.status === "accepted" && <div className="actions">
                <button className="btn ghost small" onClick={() => act(() => api(`/applications/${a.id}`, { method: "PATCH", body: { status: "completed" } }))}>Job completed</button>
                <button className="btn ghost small" onClick={() => act(() => api(`/applications/${a.id}`, { method: "PATCH", body: { status: "no_show" } }))}>No-show</button>
              </div>}
              {["accepted", "completed"].includes(a.status) && !a.reviewed &&
                <Stars onRate={(n, c) => act(() => api("/reviews", { method: "POST", body: { application_id: a.id, stars: n, comment: c } }))} />}
              {a.reported ? <p className="muted small">🚩 You reported this applicant. The admins have it.</p> : <Report appId={a.id} as="poster" done={load} />}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

function Applied() {
  const [rows, setRows] = useState<any[] | null>(null);
  const [err, setErr] = useState("");
  const load = () => api<any[]>("/me/applications").then(setRows).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const act = async (fn: () => Promise<unknown>) => { setErr(""); try { await fn(); await load(); } catch (e) { setErr((e as Error).message); } };
  if (!rows) return <div className="spinner" aria-label="Loading" />;
  if (!rows.length) return <Empty icon="🗂" title="No applications yet"><a className="btn" href="#/jobs">Find jobs</a></Empty>;
  return (
    <div className="list">
      {err && <Notice kind="error">{err}</Notice>}
      {rows.map((a) => (
        <section className="card" key={a.id}>
          <div className="job-top"><span className={`tag t-${a.role_needed}`}>{ROLE[a.role_needed]} · {KIND[a.kind]}</span><Badge status={a.status} /></div>
          <h3><a href={`#/job/${a.ref}${a.slot_date ? `/${a.slot_date}` : ""}`}>{a.clinic_name ?? a.ref}</a></h3>
          <p className="rate">{rate(a)}</p>
          <p className="muted small">📍 {place(a)}{a.slot_date ? ` · 📅 ${slot(a.slots.find((x: any) => x.date === a.slot_date) ?? a.slots[0])}` : a.slots?.[0] ? ` · 📅 ${slot(a.slots[0])}` : ""}</p>
          {a.contact && <Notice kind="ok">Contact: <b>{a.contact.name}</b>{a.contact.phone && <> · 📞 <a href={`tel:${a.contact.phone}`}>{a.contact.phone}</a></>}{a.contact.username && <> · <a href={`https://t.me/${a.contact.username}`}>Telegram</a></>}</Notice>}
          {["applied", "shortlisted"].includes(a.status) && <button className="btn ghost small" onClick={() => act(() => api(`/applications/${a.id}`, { method: "PATCH", body: { status: "withdrawn" } }))}>Withdraw</button>}
          {["accepted", "completed"].includes(a.status) && !a.reviewed &&
            <Stars onRate={(n, c) => act(() => api("/reviews", { method: "POST", body: { application_id: a.id, stars: n, comment: c } }))} />}
          {a.reported ? <p className="muted small">🚩 You reported this job poster. The admins have it.</p> : <Report appId={a.id} as="applicant" done={load} />}
        </section>
      ))}
    </div>
  );
}
