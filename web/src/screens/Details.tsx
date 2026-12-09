// Web access details (D-28): full name, roles (multi) + years each, current workplace, phone, email, MMC no. for doctors.
// Rules + validation live in SQL fn_submit_details; this form mirrors them for fast feedback.
import { useState } from "react";
import { api, type Role } from "../api";
import { Field, Notice, useRegions } from "../ui";
import type { Session } from "../App";

const ROLES: [Role, string, string][] = [
  ["doctor", "🩺 Doctor", "Find locum jobs, post availability"],
  ["ma", "💉 Medical Assistant", "Assistant medical officer (PPP)"],
  ["ca", "🧑‍⚕️ Clinic Assistant", "Front desk / clinic assistant"],
  ["clinic", "🏥 Clinic owner", "Post jobs, review applicants"],
  ["supplier", "📦 Supplier", "Products, services, events"],
];
const DENTIST_TYPES = [["gp", "GP / Medical officer"], ["specialist", "Specialist"], ["houseman", "Houseman / awaiting housemanship"], ["medical_student", "Medical student"]];

export default function Details({ s, first }: { s: Session; first?: boolean }) {
  const me = s.me!;
  const { states } = useRegions();
  const [years, setYears] = useState<Partial<Record<Role, string>>>(Object.fromEntries((me.roles ?? []).map((r) => [r.role, String(r.years)])));
  const [f, setF] = useState({
    full_name: me.full_name ?? "", workplace: me.workplace ?? "", phone: me.phone ?? "", email: me.email ?? "", mdc_no: me.mdc_no ?? "",
    doctor_segment: me.role === "doctor" ? me.segment ?? "gp" : "gp", home_region_id: me.home_region_id ? String(me.home_region_id) : "",
    clinic_name: me.org?.kind === "clinic" ? me.org.name ?? "" : "", clinic_phone: me.org?.kind === "clinic" ? me.org.phone ?? "" : "",
    clinic_email: me.org?.kind === "clinic" ? me.org.email ?? "" : "",
  });
  const [consent, setConsent] = useState({ platform_use: !!me.consent.platform_use, marketing: !!me.consent.marketing, third_party_sharing: !!me.consent.third_party_sharing });
  const [msg, setMsg] = useState<{ k: "ok" | "error"; t: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const picked = ROLES.map(([r]) => r).filter((r) => r in years);
  const toggle = (r: Role) => setYears((y) => { const n = { ...y }; if (r in n) delete n[r]; else n[r] = ""; return n; });
  const isDoctor = "doctor" in years;
  const isClinic = "clinic" in years;   // D-46: clinic name, phone, email required (self-declared)
  const needMdc = isDoctor && ["gp", "specialist"].includes(f.doctor_segment);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg(null);
    if (!picked.length) return setMsg({ k: "error", t: "Pick at least one role." });
    if (!consent.platform_use) return setMsg({ k: "error", t: "Please accept the privacy notice to continue." });
    setBusy(true);
    try {
      await api("/me/consent", { method: "POST", body: consent });
      await api("/me/details", { method: "POST", body: { ...f, mdc_no: needMdc ? f.mdc_no : "", roles: picked.map((r) => ({ role: r, years: years[r] })) } });
      await s.refresh();
      setMsg({ k: "ok", t: "Saved." });
      // first run: stay on the screen the member was opening (it re-renders now that details are complete)
    } catch (e) { setMsg({ k: "error", t: (e as Error).message }); }
    setBusy(false);
  };

  return (
    <form className="card form" onSubmit={submit}>
      <h2>{first ? "Verify your details to use JomLocum" : "My details"}</h2>
      <p className="muted small">Free. One-time. Clinics see verified members first. Your phone and email are never shown publicly; your phone is shared only after an application is accepted.</p>

      <Field label="Full name (as registered)"><input required minLength={3} maxLength={100} autoComplete="name" value={f.full_name} onChange={(e) => set({ full_name: e.target.value })} /></Field>

      <fieldset><legend>Role (pick all that apply) and years of experience</legend>
        <div className="roles">
          {ROLES.map(([r, label, hint]) => {
            const on = r in years;
            return (
              <div key={r} className={`role ${on ? "on" : ""}`}>
                <label className="check"><input type="checkbox" checked={on} onChange={() => toggle(r)} /> <span><b>{label}</b><br /><small className="muted">{hint}</small></span></label>
                {on && <label className="yrs">Years <input type="number" inputMode="numeric" required min={0} max={60} value={years[r] ?? ""} aria-label={`Years of experience as ${label}`}
                  onChange={(e) => setYears((y) => ({ ...y, [r]: e.target.value }))} /></label>}
              </div>
            );
          })}
        </div>
      </fieldset>

      {isClinic && <fieldset className="field">
        <legend>🏥 Clinic details <small className="muted">(required for clinics · self-declared · shown to members you accept)</small></legend>
        <Field label="Clinic name"><input required minLength={3} maxLength={100} placeholder="Klinik XXX" autoComplete="organization" value={f.clinic_name} onChange={(e) => set({ clinic_name: e.target.value })} /></Field>
        <div className="grid2">
          <Field label="Clinic phone number"><input required type="tel" inputMode="tel" placeholder="03-1234 5678" value={f.clinic_phone} onChange={(e) => set({ clinic_phone: e.target.value })} /></Field>
          <Field label="Clinic email"><input required type="email" placeholder="admin@klinikxxx.my" value={f.clinic_email} onChange={(e) => set({ clinic_email: e.target.value })} /></Field>
        </div>
      </fieldset>}

      {isDoctor && <div className="grid2">
        <Field label="Doctor type"><select value={f.doctor_segment} onChange={(e) => set({ doctor_segment: e.target.value })}>
          {DENTIST_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        {needMdc && <Field label="MMC registration no." hint="Malaysian Medical Council full registration. Self-declared."><input required pattern="[A-Za-z0-9/\- ]{3,20}" value={f.mdc_no} onChange={(e) => set({ mdc_no: e.target.value })} /></Field>}
      </div>}

      <Field label="Current workplace" hint='Clinic or company name, e.g. "Klinik Senyum, Puchong"'><input required minLength={2} maxLength={120} autoComplete="organization" value={f.workplace} onChange={(e) => set({ workplace: e.target.value })} /></Field>
      <div className="grid2">
        <Field label="Phone number" hint="Malaysian number, e.g. 012-345 6789"><input required type="tel" inputMode="tel" autoComplete="tel" value={f.phone} onChange={(e) => set({ phone: e.target.value })} /></Field>
        <Field label="Email"><input required type="email" autoComplete="email" value={f.email} onChange={(e) => set({ email: e.target.value })} /></Field>
      </div>
      <Field label="Home state" hint="Used for job alerts near you."><select value={f.home_region_id} onChange={(e) => set({ home_region_id: e.target.value })}>
        <option value="">Choose…</option>{states.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>

      <fieldset><legend>Privacy choices</legend>
        <label className="check"><input type="checkbox" checked={consent.platform_use} onChange={(e) => setConsent({ ...consent, platform_use: e.target.checked })} /> <span>I agree to the <a href="#/privacy">privacy notice</a> (required)</span></label>
        <label className="check"><input type="checkbox" checked={consent.marketing} onChange={(e) => setConsent({ ...consent, marketing: e.target.checked })} /> Send me news about medical events and offers (optional)</label>
        <label className="check"><input type="checkbox" checked={consent.third_party_sharing} onChange={(e) => setConsent({ ...consent, third_party_sharing: e.target.checked })} /> Share my name, role and area with verified medical suppliers and event organisers. Never my phone or email. (optional)</label>
      </fieldset>
      {msg && <Notice kind={msg.k}>{msg.t}</Notice>}
      <button className="btn wide" disabled={busy}>{busy ? "Saving…" : first ? "Submit and continue" : "Save details"}</button>
    </form>
  );
}
