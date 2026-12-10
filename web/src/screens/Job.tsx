import { useEffect, useState } from "react";
import { api, BOT, type Listing } from "../api";
import { Badge, Notice } from "../ui";
import { KIND, ROLE, place, rate, slot, ago } from "../format";
import { SignIn, type Session } from "../App";

export default function Job({ ref_, date, s }: { ref_: string; date?: string; s: Session }) {
  const [l, setL] = useState<Listing | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);
  const [apply, setApply] = useState(false);
  const [apc, setApc] = useState<"" | "yes" | "no">("");

  useEffect(() => { api<Listing>(`/listings/${ref_}`).then(setL).catch((e) => setErr(e.message)); }, [ref_]);
  if (err) return <Notice kind="error">{err}</Notice>;
  if (!l) return <div className="spinner" aria-label="Loading" />;

  // doctor jobs need an APC covering the dates (DB rule) → ask inline instead of failing after the form
  const lastDate = l.slots?.length ? l.slots.map((x) => x.date).sort().slice(-1)[0] : "";
  // D-48: one Yes/No — APC active for the year of the job (Malaysian APCs run per calendar year → 31 Dec)
  const day = date && l.slots?.some((x) => x.date === date) ? date : undefined;   // D-49: opened from a per-date card
  const need = day || lastDate || new Date().toISOString().slice(0, 10);
  const apcYear = Number(need.slice(0, 4));
  const needApc = s.me?.role === "doctor" && l.role_needed === "doctor" && l.kind !== "available" && (!s.me.apc_expiry || s.me.apc_expiry.slice(0, 10) < need);
  const submit = async () => {
    setBusy(true); setErr("");
    try {
      if (needApc) {
        if (!apc) throw new Error(`Please answer: APC still active for ${apcYear}?`);
        if (apc === "no") throw new Error("Doctor locums need an active APC (Medical Act 1971). Once it's renewed, you can apply.");
        await api("/me", { method: "PATCH", body: { apc_expiry: `${apcYear}-12-31` } });
        await s.refresh();
      }
      await api(`/listings/${l.ref}/apply`, { method: "POST", body: { message: msg, date: day } }); setDone("Sent! The poster gets your profile. If they accept, their contact appears in 📋 My jobs and in Telegram."); }
    catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  const share = async () => {
    const url = `${location.origin}${location.pathname}#/job/${l.ref}`;
    if (navigator.share) await navigator.share({ title: `${ROLE[l.role_needed]} ${KIND[l.kind]} ${l.ref}`, url }).catch(() => {});
    else { await navigator.clipboard.writeText(url); setDone("Link copied."); }
  };

  return (
    <article className="card detail">
      <a href="#/jobs" className="back">← All jobs</a>
      <div className="job-top"><span className={`tag t-${l.role_needed}`}>{ROLE[l.role_needed]} · {KIND[l.kind]}</span><Badge status={l.status} /></div>
      <h1>{l.kind === "available" ? (l.contact_name ?? "Locum available") : l.clinic_name}</h1>
      <p className="rate big">{rate(l)}</p>
      <dl>
        <dt>Location</dt><dd>{place(l) || "To confirm"}</dd>
        {l.specialty && <><dt>Specialty</dt><dd>{l.specialty}</dd></>}
        <dt>When</dt><dd>{l.slots?.length ? <ul className="plain">{l.slots.map((x) => <li key={x.date + x.start}>{x.date === day ? <b>{slot(x)} ← this date</b> : slot(x)}</li>)}</ul> : l.kind === "permanent" ? "Permanent / part-time" : "To confirm"}</dd>
        {l.kind !== "available" && l.contact_name && <><dt>Contact</dt><dd>{l.contact_name}</dd></>}
        {l.requirements && <><dt>Requirements</dt><dd>{l.requirements}</dd></>}
        {l.notes && <><dt>Notes</dt><dd>{l.notes}</dd></>}
        {!!l.rating_count && <><dt>Rating</dt><dd>⭐ {Number(l.rating_avg).toFixed(1)} from {l.rating_count} reviews</dd></>}
        <dt>Reference</dt><dd><code>{l.ref}</code> · posted {ago(l.posted_at)}</dd>
      </dl>
      {done && <Notice kind="ok">{done}</Notice>}
      {done && l.kind !== "available" && <p className="small">📄 <b>(Optional) Upload your CV/Resume for better locum request approval chance.</b> <a href={`https://t.me/${BOT}?start=cv`}>Upload in Telegram</a> (PDF, Word or image, max 10 MB; shared only with posters you apply to).</p>}
      {err && <Notice kind="error">{err}</Notice>}
      {l.status === "open" && !done && (
        !s.me ? (apply ? <SignIn s={s} /> : <div className="actions"><button className="btn" onClick={() => setApply(true)}>{l.kind === "available" ? "📩 Contact this locum" : "✋ Apply"}</button>
          <a className="btn ghost" href={`https://t.me/${BOT}?start=apply_${l.ref}`}>Apply in Telegram</a></div>)
        : apply ? (
          <div className="apply">
            {needApc && <fieldset className="field"><legend>APC still active {apcYear === new Date().getFullYear() ? `this year (${apcYear})` : `for ${apcYear}`}?</legend>
              <div className="row chips">
                <label className="check"><input type="radio" name="apc" checked={apc === "yes"} onChange={() => setApc("yes")} /> Yes</label>
                <label className="check"><input type="radio" name="apc" checked={apc === "no"} onChange={() => setApc("no")} /> No</label>
              </div></fieldset>}
            <textarea rows={3} maxLength={500} placeholder="Optional message, e.g. your availability" value={msg} onChange={(e) => setMsg(e.target.value)} />
            <button className="btn" disabled={busy} onClick={submit}>{busy ? "Sending…" : day ? `Apply for ${slot(l.slots.find((x) => x.date === day)!)}` : "Send application"}</button>
          </div>
        ) : <div className="actions"><button className="btn" onClick={() => setApply(true)}>{l.kind === "available" ? "📩 Contact this locum" : "✋ Apply"}</button></div>
      )}
      <div className="actions">
        <button className="btn ghost" onClick={share}>Share</button>
        {l.group_url && <a className="btn ghost" href={l.group_url}>View in Telegram group</a>}
      </div>
      <p className="small muted">Your phone number is shared only if the poster accepts you. Report a problem: message @{BOT}.<br />Listings are posted by members and not verified by LocumJom. Check the job and the clinic before you start. <a href="#/privacy">Details</a></p>
    </article>
  );
}
