import { useState } from "react";
import { api } from "../api";
import { Chip, Field, Notice, useRegions } from "../ui";
import { toSen, rm } from "../format";
import type { Session } from "../App";

type SlotIn = { date: string; part: string; start: string; end: string };
const blank = (): SlotIn => ({ date: "", part: "custom", start: "09:00", end: "18:00" });

export default function Post({ s }: { s: Session }) {
  const me = s.me!;
  const { states, districts } = useRegions();
  // D-45: jobs = clinic / supplier / event organiser; doctors & Clinic Assistant post only their own availability
  const has = (r: string) => me.role === r || me.roles.some((x) => x.role === r);
  const canJobs = has("clinic") || has("supplier");
  const canAvail = has("doctor") || has("ca") || has("ma");
  const [kind, setKind] = useState(canJobs ? "locum_vacancy" : "available");
  const [role, setRole] = useState(me.role === "ca" || me.role === "ma" ? me.role : "doctor");
  const [f, setF] = useState({ clinic_name: me.org?.name ?? "", contact_name: me.display_name ?? "", state_id: me.home_region_id ? String(me.home_region_id) : "",
    district_id: "", area: "", rate_rm: "", rate_unit: "hour", rate_percent: "", rate_note: "", specialty: "", requirements: "", notes: "" });
  const [slots, setSlots] = useState<SlotIn[]>([blank()]);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState<{ ref: string; status: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

  const clinicReady = has("supplier") || (me.org?.kind === "clinic" && !!me.org.name && !!me.org.phone && !!me.org.email);
  if (canJobs && !clinicReady && !canAvail) return <Notice>Add your clinic details (name, phone, email) in <a href="#/details">My details</a> to post jobs.</Notice>;
  if (!canJobs && !canAvail) return <Notice>Only clinics, suppliers and event organisers can post jobs. Add <b>Clinic</b> or <b>Supplier</b> as a role in <a href="#/details">My details</a>.</Notice>;
  const sen = f.rate_rm ? toSen(f.rate_rm) : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr("");
    if (!f.rate_rm && !f.rate_percent) return setErr("Please add the rate as a number (RM or %). The amount is your choice.");
    if (f.rate_rm && sen === null) return setErr("Rate must be a number, e.g. 40 or 350.50");
    if (kind !== "permanent" && !slots.some((x) => x.date)) return setErr("Please add at least one date.");
    setBusy(true);
    try {
      const body = { ...f, kind, role_needed: role, state_id: Number(f.state_id) || null, district_id: Number(f.district_id) || null,
        rate_unit: f.rate_rm ? f.rate_unit : undefined,
        slots: slots.filter((x) => x.date).map((x) => x.part === "custom" ? x : { date: x.date, part: x.part }) };
      setOk(await api("/listings", { method: "POST", body }));
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };

  if (ok) return (
    <section className="card">
      <h2>{ok.status === "open" ? "✅ Your listing is live" : "🟡 Sent for a quick admin check"}</h2>
      <p>Reference <code>{ok.ref}</code>. {ok.status === "open" ? "It is now in the Telegram group and on LocumJom. Applicants appear in 📋 My jobs and by Telegram DM." : "We will post it once approved."}</p>
      <div className="actions"><a className="btn" href="#/my">Go to My jobs</a><button className="btn ghost" onClick={() => setOk(null)}>Post another</button></div>
    </section>
  );

  return (
    <form className="card form" onSubmit={submit}>
      <h2>Post a listing</h2>
      <p className="muted small">Tip: you can also just send your job text to the bot in Telegram, in any format.</p>
      {canJobs && !clinicReady && <p className="muted small">Add your clinic details (name, phone, email) in <a href="#/details">My details</a> to post jobs.</p>}
      {!canJobs && <p className="muted small">Posting a job for a clinic? Add <b>Clinic</b> as a role in <a href="#/details">My details</a> first.</p>}
      <Field label="Type">
        <div className="row chips">
          {canAvail && <Chip on={kind === "available"} onClick={() => setKind("available")}>🙋 I am available</Chip>}
          {canJobs && clinicReady && <><Chip on={kind === "locum_vacancy"} onClick={() => setKind("locum_vacancy")}>Locum needed</Chip>
          <Chip on={kind === "permanent"} onClick={() => setKind("permanent")}>Hiring (permanent / part-time)</Chip></>}
        </div>
      </Field>
      {kind !== "available" && (
        <Field label="Who do you need?">
          <div className="row chips"><Chip on={role === "doctor"} onClick={() => setRole("doctor")}>🩺 Doctor</Chip><Chip on={role === "ma"} onClick={() => setRole("ma")}>💉 Medical Assistant</Chip><Chip on={role === "ca"} onClick={() => setRole("ca")}>🧑‍⚕️ Clinic Assistant</Chip></div>
        </Field>
      )}
      {kind !== "available" && <Field label="Clinic name"><input required value={f.clinic_name} onChange={(e) => set({ clinic_name: e.target.value })} maxLength={60} /></Field>}
      <div className="grid2">
        <Field label="State"><select required value={f.state_id} onChange={(e) => set({ state_id: e.target.value, district_id: "" })}>
          <option value="">Choose…</option>{states.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
        <Field label="District"><select value={f.district_id} onChange={(e) => set({ district_id: e.target.value })} disabled={!f.state_id}>
          <option value="">Choose…</option>{districts(f.state_id).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
      </div>
      <Field label="Area / town" hint="e.g. Puchong, Bangsar, Taman Desa"><input value={f.area} onChange={(e) => set({ area: e.target.value })} maxLength={40} /></Field>

      {kind !== "permanent" && (
        <fieldset className="slots"><legend>Dates</legend>
          {slots.map((x, i) => (
            <div className="slot" key={i}>
              <input type="date" aria-label="Date" value={x.date} onChange={(e) => setSlots(slots.map((y, j) => j === i ? { ...y, date: e.target.value } : y))} />
              <select aria-label="Time" value={x.part} onChange={(e) => setSlots(slots.map((y, j) => j === i ? { ...y, part: e.target.value } : y))}>
                <option value="custom">Set time</option><option value="full_day">Full day</option><option value="morning">Morning</option>
                <option value="afternoon">Afternoon</option><option value="evening">Evening</option>
              </select>
              {x.part === "custom" && <>
                <input type="time" aria-label="Start" value={x.start} onChange={(e) => setSlots(slots.map((y, j) => j === i ? { ...y, start: e.target.value } : y))} />
                <input type="time" aria-label="End" value={x.end} onChange={(e) => setSlots(slots.map((y, j) => j === i ? { ...y, end: e.target.value } : y))} />
              </>}
              {slots.length > 1 && <button type="button" className="icon" aria-label="Remove date" onClick={() => setSlots(slots.filter((_, j) => j !== i))}>✕</button>}
            </div>
          ))}
          {slots.length < 14 && <button type="button" className="btn ghost small" onClick={() => setSlots([...slots, { ...slots[slots.length - 1], date: "" }])}>+ Add date</button>}
        </fieldset>
      )}

      <fieldset><legend>Rate</legend>
        <div className="grid3">
          <Field label="RM"><input inputMode="decimal" placeholder="40" value={f.rate_rm} onChange={(e) => set({ rate_rm: e.target.value })} /></Field>
          <Field label="Per"><select value={f.rate_unit} onChange={(e) => set({ rate_unit: e.target.value })}>
            <option value="hour">hour</option><option value="day">day</option><option value="session">session</option><option value="month">month</option></select></Field>
          <Field label="or %"><input inputMode="decimal" placeholder="35" value={f.rate_percent} onChange={(e) => set({ rate_percent: e.target.value })} /></Field>
        </div>
        <Field label="Rate note (optional)" hint="Examples: doctor RM40–80/hr or per session · MA RM20–35/hr · clinic assistant RM10–15/hr. The amount is your choice.">
          <input placeholder="whichever is higher" value={f.rate_note} onChange={(e) => set({ rate_note: e.target.value })} maxLength={60} /></Field>
        {sen !== null && <p className="small muted">Shows as {rm(sen)}{{ hour: "/hr", day: "/day", session: "/session", month: "/month" }[f.rate_unit]}</p>}
      </fieldset>

      <Field label="Contact name" hint="Shown on the card. Your phone number is never shown publicly."><input value={f.contact_name} onChange={(e) => set({ contact_name: e.target.value })} maxLength={40} /></Field>
      {role === "doctor" && <Field label="Specialty (optional)"><input value={f.specialty} onChange={(e) => set({ specialty: e.target.value })} maxLength={40} /></Field>}
      <Field label="Requirements (optional)" hint="Language requirements are fine. Race, religion, gender or marital-status requirements are not allowed.">
        <input value={f.requirements} onChange={(e) => set({ requirements: e.target.value })} maxLength={200} /></Field>
      <Field label="Notes (optional)"><textarea rows={2} value={f.notes} onChange={(e) => set({ notes: e.target.value })} maxLength={500} /></Field>
      {err && <Notice kind="error">{err}</Notice>}
      <button className="btn wide" disabled={busy}>{busy ? "Posting…" : "Post listing"}</button>
    </form>
  );
}
