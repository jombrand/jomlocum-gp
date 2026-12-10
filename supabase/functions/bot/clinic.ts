// D-46: clinic registration in the bot — clinic name → clinic phone → clinic email (self-declared, format checks only).
// State lives in bot_state step 'clinic': { stage, name?, phone?, then: 'state' | 'post', held? }  (held = job post waiting to go live)
import { type Ctx, type Profile, normPhone, audit } from "../_shared/service.ts";
import { friendly } from "../_shared/db.ts";
import { esc } from "../_shared/card.ts";

export type ClinicStep = { stage: "name" | "phone" | "email"; name?: string; phone?: string; then: "state" | "post"; held?: unknown };

const ASK: Record<ClinicStep["stage"], [string, string]> = {
  name: ["🏥 <b>Clinic details (1/3)</b>\nWhat is the clinic name?", "Klinik XXX"],
  phone: ["📞 <b>Clinic details (2/3)</b>\nClinic phone number?", "03-1234 5678"],
  email: ["📧 <b>Clinic details (3/3)</b>\nClinic email?", "admin@klinikxxx.my"],
};
const EMAIL = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i;

async function save(ctx: Ctx, tgId: number, data: ClinicStep) {
  await ctx.sql`insert into bot_state (tg_user_id, step, data) values (${tgId}, 'clinic', ${ctx.sql.json(data as never)})
                on conflict (tg_user_id) do update set step = excluded.step, data = excluded.data, updated_at = now()`;
}
export async function askClinic(ctx: Ctx, tgId: number, stage: ClinicStep["stage"]) {
  const [text, placeholder] = ASK[stage];
  await ctx.tg.send(tgId, text, { reply_markup: { force_reply: true, input_field_placeholder: placeholder } });
}

/** Start (or restart) the clinic details questions. */
export async function startClinic(ctx: Ctx, p: Profile, then: ClinicStep["then"], held?: unknown) {
  const tgId = Number(p.tg_user_id);
  await save(ctx, tgId, { stage: "name", then, held });
  await ctx.tg.send(tgId, "Clinics give their clinic name, phone and email once. Shown to members you accept; never public.");
  await askClinic(ctx, tgId, "name");
}

/** One answer. Returns the finished step (caller continues) or null while still asking. */
export async function onClinicText(ctx: Ctx, p: Profile, st: ClinicStep, text: string): Promise<ClinicStep | null> {
  const tgId = Number(p.tg_user_id);
  const t = text.trim();
  if (st.stage === "name") {
    if (t.length < 3 || t.length > 100) { await ctx.tg.send(tgId, "Please type the clinic name, e.g. Klinik XXX."); return null; }
    await save(ctx, tgId, { ...st, stage: "phone", name: t }); await askClinic(ctx, tgId, "phone"); return null;
  }
  if (st.stage === "phone") {
    const ph = normPhone(t);
    if (!ph) { await ctx.tg.send(tgId, "Please type a Malaysian number, e.g. 03-1234 5678 or 012-345 6789."); return null; }
    await save(ctx, tgId, { ...st, stage: "email", phone: ph }); await askClinic(ctx, tgId, "email"); return null;
  }
  if (!EMAIL.test(t) || t.length > 254) { await ctx.tg.send(tgId, "Please type a valid email, e.g. admin@klinik.my."); return null; }
  try {
    await ctx.sql`select fn_save_clinic(${p.id}, ${st.name!}, ${st.phone!}, ${t})`;
  } catch (e) { await ctx.tg.send(tgId, esc(friendly(e))); return null; }
  await ctx.sql`delete from bot_state where tg_user_id = ${tgId}`;
  await audit(ctx, String(tgId), "clinic_details", "profile", p.id);
  await ctx.tg.send(tgId, `✅ Clinic saved: <b>${esc(st.name!)}</b>\n📞 ${esc(st.phone!)} · 📧 ${esc(t.toLowerCase())}\nChange it any time in 👤 Profile → Open LocumJom.`);
  return st;
}
