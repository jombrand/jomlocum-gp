import { useState } from "react";
import { api, type Role } from "../api";
import { Field, Notice } from "../ui";
import type { Session } from "../App";

const ROLE_LABEL: Record<Role, string> = { doctor: "Doctor", ma: "Medical Assistant", ca: "Clinic Assistant", clinic: "Clinic owner", supplier: "Supplier" };
// D-53: personal registration numbers are self-declared (no admin check) and shown to job providers when you apply.
// Clinic / company SSM and KKM numbers are edited in the organisation section above.
const REG: Partial<Record<Role, [string, string][]>> = {
  doctor: [["apc", "APC number (Annual Practising Certificate)"]],
};

export default function Profile({ s }: { s: Session }) {
  const me = s.me!;
  const roles = (me.roles ?? []).map((r) => r.role);
  const has = (r: Role) => roles.includes(r) || me.role === r;
  const orgRole: Role | null = has("clinic") ? "clinic" : has("supplier") ? "supplier" : null;
  const [f, setF] = useState({ display_name: me.display_name ?? "", specialty: me.specialty ?? "", apc_expiry: me.apc_expiry?.slice(0, 10) ?? "", bio: me.bio ?? "" });
  const [org, setOrg] = useState({ name: me.org?.name ?? "", phone: me.org?.phone ?? "", email: me.org?.email ?? "", ssm_no: me.org?.ssm_no ?? "", kkm_reg_no: me.org?.kkm_reg_no ?? "", supplier_category: me.org?.supplier_category ?? "",
    address: me.org?.address ?? "", website: me.org?.website ?? "" });
  const [consent, setConsent] = useState({ marketing: !!me.consent.marketing, third_party_sharing: !!me.consent.third_party_sharing });
  const [v, setV] = useState({ kind: "", number: "" });
  const [msg, setMsg] = useState<{ k: "ok" | "error"; t: string } | null>(null);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const regKinds = roles.flatMap((r) => REG[r] ?? []);
  const current: Record<string, string | null | undefined> = { apc: me.apc_no, ca_cert: me.ca_cert_no };

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg(null);
    try {
      await api("/me/consent", { method: "POST", body: consent });
      await api("/me", { method: "PATCH", body: { ...f, apc_expiry: f.apc_expiry || null, ...(orgRole && org.name ? { org } : {}) } });
      await s.refresh();
      setMsg({ k: "ok", t: "Saved." });
    } catch (e) { setMsg({ k: "error", t: (e as Error).message }); }
  };
  const saveReg = async () => {
    setMsg(null);
    try { await api("/verifications", { method: "POST", body: v }); await s.refresh(); setV({ kind: "", number: "" }); setMsg({ k: "ok", t: "Saved. Shown to clinics when you apply." }); }
    catch (e) { setMsg({ k: "error", t: (e as Error).message }); }
  };

  return (
    <form className="card form" onSubmit={save}>
      <h2>Your profile</h2>
      <p className="muted small">Signed in as {me.display_name}{me.tg_username ? ` (@${me.tg_username})` : ""}
        {me.rating_count ? ` · ⭐ ${Number(me.rating_avg).toFixed(1)} (${me.rating_count})` : ""}</p>

      <fieldset><legend>My details</legend>
        <dl className="kv">
          <dt>Full name</dt><dd>{me.full_name}</dd>
          <dt>Roles</dt><dd>{(me.roles ?? []).map((r) => `${ROLE_LABEL[r.role]} · ${r.years} yr${r.years === 1 ? "" : "s"}`).join(" · ")}</dd>
          <dt>Workplace</dt><dd>{me.workplace}</dd>
          <dt>Phone</dt><dd>{me.phone}</dd>
          <dt>Email</dt><dd>{me.email}</dd>
          {me.mdc_no && <><dt>MMC no.</dt><dd>{me.mdc_no}</dd></>}
        </dl>
        <a className="btn ghost" href="#/details">Edit my details</a>
      </fieldset>

      <div className="grid2">
        <Field label="Name shown to others" hint='e.g. "Dr Aisyah"'><input required maxLength={60} value={f.display_name} onChange={(e) => set({ display_name: e.target.value })} /></Field>
        {has("doctor") && (() => {   // D-48: Yes/No, self-declared; Yes = active to 31 Dec this year (kept if already later)
          const y = new Date().getFullYear(); const on = !!f.apc_expiry && f.apc_expiry >= `${y}-01-01`;
          return <Field label={`APC still active this year (${y})?`} hint="Needed to apply for doctor locums (Medical Act 1971). Self-declared.">
            <div className="row chips">
              <label className="check"><input type="radio" name="apc" checked={on} onChange={() => set({ apc_expiry: on ? f.apc_expiry : `${y}-12-31` })} /> Yes</label>
              <label className="check"><input type="radio" name="apc" checked={!on} onChange={() => set({ apc_expiry: "" })} /> No</label>
            </div></Field>;
        })()}
      </div>
      {has("doctor") && <Field label="Specialty (optional)"><input value={f.specialty} onChange={(e) => set({ specialty: e.target.value })} /></Field>}
      {orgRole && <fieldset><legend>{orgRole === "clinic" ? "Clinic" : "Company"}</legend>
        <Field label="Name"><input required={orgRole === "clinic"} placeholder={orgRole === "clinic" ? "Klinik XXX" : undefined} value={org.name} onChange={(e) => setOrg({ ...org, name: e.target.value })} /></Field>
        <div className="grid2">
          <Field label={orgRole === "clinic" ? "Clinic phone number" : "Phone"}><input required={orgRole === "clinic"} type="tel" inputMode="tel" placeholder="03-1234 5678" value={org.phone} onChange={(e) => setOrg({ ...org, phone: e.target.value })} /></Field>
          <Field label={orgRole === "clinic" ? "Clinic email" : "Email"}><input required={orgRole === "clinic"} type="email" value={org.email} onChange={(e) => setOrg({ ...org, email: e.target.value })} /></Field>
        </div>
        <div className="grid2">
          {orgRole === "clinic" && <Field label="KKM registration no. (Act 586)"><input value={org.kkm_reg_no} onChange={(e) => setOrg({ ...org, kkm_reg_no: e.target.value })} /></Field>}
          <Field label="SSM no."><input value={org.ssm_no} onChange={(e) => setOrg({ ...org, ssm_no: e.target.value })} /></Field>
          {orgRole === "supplier" && <Field label="Category"><select value={org.supplier_category} onChange={(e) => setOrg({ ...org, supplier_category: e.target.value })}>
            <option value="">Choose…</option>{["Equipment", "Consumables", "Software", "Medical lab", "Education & events", "Financing", "Recruitment", "Other"].map((c) => <option key={c}>{c}</option>)}</select></Field>}
        </div>
        <Field label="Address"><input value={org.address} onChange={(e) => setOrg({ ...org, address: e.target.value })} /></Field>
        <Field label="Website"><input type="url" value={org.website} onChange={(e) => setOrg({ ...org, website: e.target.value })} /></Field>
      </fieldset>}
      <Field label="Short bio (optional)"><textarea rows={2} maxLength={600} value={f.bio} onChange={(e) => set({ bio: e.target.value })} /></Field>

      <fieldset><legend>Optional privacy choices</legend>
        <label className="check"><input type="checkbox" checked={consent.marketing} onChange={(e) => setConsent({ ...consent, marketing: e.target.checked })} /> Send me news about medical events and offers</label>
        <label className="check"><input type="checkbox" checked={consent.third_party_sharing} onChange={(e) => setConsent({ ...consent, third_party_sharing: e.target.checked })} /> Share my name, role and area with medical suppliers and event organisers. Never my phone or email.</label>
      </fieldset>
      {msg && <Notice kind={msg.k}>{msg.t}</Notice>}
      <button className="btn wide">Save</button>

      {regKinds.length > 0 && (
        <fieldset><legend>Registration numbers (optional)</legend>
          <p className="muted small">Shown to the clinic when you apply, so they can check it themselves. JomLocum does not verify it.</p>
          {regKinds.map(([k, l]) => current[k] ? <p key={k} className="small">{l}: <b>{current[k]}</b></p> : null)}
          <div className="grid3">
            <select value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value })}><option value="">Number type…</option>{regKinds.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <input placeholder="Number" value={v.number} onChange={(e) => setV({ ...v, number: e.target.value })} />
          </div>
          <button type="button" className="btn ghost" disabled={!v.kind || !v.number} onClick={saveReg}>Save number</button>
        </fieldset>
      )}
      <p className="small"><a href="#/privacy">Download or delete my data</a> · <button type="button" className="link" onClick={s.signOut}>Sign out</button></p>
    </form>
  );
}
