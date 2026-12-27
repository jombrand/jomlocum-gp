// LocumJom web/Mini App REST API. Public reads = public_listings/public_events projections only (F6).
// Writes require a session token minted from verified Telegram initData or Login Widget data.
import { json, friendly } from "../_shared/db.ts";
import { verifyInitData, verifyLoginWidget, signSession, verifySession } from "../_shared/auth.ts";
import { moderateListing } from "../_shared/moderate.ts";
import { missingFields, toSen, type Extracted } from "../_shared/extract.ts";
import { NOTICE_VERSION } from "../_shared/copy.ts";
import { submitReport } from "../bot/reports.ts";
import {
  type Ctx, type Profile, upsertTgProfile, profileByTg, recordConsent, hasConsent, createListing, publishListing,
  setListingStatus, applyToListing, decideApplication, markOutcome, sendCv, logModeration, findDuplicate, audit, syncCard, cardRow,
} from "../_shared/service.ts";

// deno-lint-ignore no-explicit-any
type Any = any;
class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }

// full_name, phone, email, workplace, roles, MMC go through POST /me/details (validated in fn_submit_details).
const PROFILE_FIELDS = ["display_name", "specialty", "bio", "home_region_id", "apc_expiry"] as const;
const SEGMENT_ROLE: Record<string, string> = { gp: "doctor", specialist: "doctor", medical_student: "doctor", houseman: "doctor",
  locum_ca: "ca", locum_ma: "ma", clinic_provider: "clinic", clinic_manager: "clinic", supplier: "supplier", event_organiser: "supplier" };

/** CORS compares ORIGINS (scheme+host+port). WEB_URL may carry a path (GitHub Pages: https://x.github.io/jomlocum) → never echo it raw. */
export function cors(origin: string | null, allowed: string): Record<string, string> {
  let allowedOrigin = allowed;
  try { allowedOrigin = new URL(allowed).origin; } catch { /* keep */ }
  const ok = origin && (origin === allowedOrigin || origin.startsWith("http://localhost") || origin === "https://web.telegram.org");
  return {
    "access-control-allow-origin": ok ? origin! : allowedOrigin,
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "vary": "origin",
  };
}

async function me(ctx: Ctx, req: Request): Promise<Profile> {
  const tok = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const uid = tok ? await verifySession(tok, ctx.env.SESSION_SECRET) : null;
  if (!uid) throw new HttpError(401, "Please sign in again.");
  const p = await profileByTg(ctx, uid);
  if (!p) throw new HttpError(401, "Account not found.");
  if (p.banned_at) throw new HttpError(403, "Your account is restricted.");
  return p;
}
async function meConsented(ctx: Ctx, req: Request) {
  const p = await me(ctx, req);
  if (!(await hasConsent(ctx, p.id)) || !p.onboarded_at) throw new HttpError(403, "Please complete sign-up first.");
  return p;
}
const intArr = (v: string | null) => v ? v.split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0) : null;
const isAdmin = (ctx: Ctx, p: Profile) => ctx.env.TG_ADMIN_IDS.includes(Number(p.tg_user_id));

export async function handleApi(ctx: Ctx, req: Request): Promise<Response> {
  const h = cors(req.headers.get("origin"), ctx.env.WEB_URL);
  if (req.method === "OPTIONS") return new Response(null, { headers: h });
  try {
    const url = new URL(req.url);
    const path = url.pathname.replace(/^.*?\/api(?=\/|$)/, "") || "/";
    if (Number(req.headers.get("content-length") ?? 0) > 100_000) throw new HttpError(413, "Request too large.");   // audit: JSON bodies are small; no uploads here
    const body = ["POST", "PATCH"].includes(req.method) ? await req.json().catch(() => ({})) : {};
    const out = await route(ctx, req, req.method, path, url.searchParams, body);
    return json(out, 200, h);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status, h);
    return json({ error: friendly(e) }, 400, h);
  }
}

async function route(ctx: Ctx, req: Request, m: string, path: string, q: URLSearchParams, b: Any): Promise<unknown> {
  const seg = path.split("/").filter(Boolean);
  const sql = ctx.sql;

  // ── auth
  if (m === "POST" && path === "/auth") {
    const u = b.initData ? await verifyInitData(b.initData, ctx.env.TG_BOT_TOKEN)
      : b.widget ? await verifyLoginWidget(b.widget, ctx.env.TG_BOT_TOKEN) : null;
    if (!u) throw new HttpError(401, "Telegram sign-in could not be verified.");
    const p = await upsertTgProfile(ctx, u);
    return { token: await signSession(u.id, ctx.env.SESSION_SECRET), profile: await profileOut(ctx, p) };
  }

  // ── public reads
  if (m === "GET" && path === "/regions") {
    return await sql`select id, level, parent_id, name from regions where country_code = 'MY' order by level, name`;
  }
  if (m === "GET" && path === "/listings") {
    const kinds = q.get("kinds")?.split(",").filter((k) => ["locum_vacancy", "permanent", "available"].includes(k)) ?? null;
    const role = ["doctor", "ca", "ma"].includes(q.get("role") ?? "") ? q.get("role") : null;
    const minRate = q.get("min_rate") ? toSen(q.get("min_rate")!) ?? null : null;
    // D-49: one row per date (multi-date listing → one web card per date); Telegram keeps one card
    const rows = await sql`select * from search_listing_dates(
      p_role => ${role}::role_needed, p_kinds => ${kinds}::listing_kind[], p_state_ids => ${intArr(q.get("states"))}::int[],
      p_district_ids => ${intArr(q.get("districts"))}::int[], p_date_from => ${q.get("from") || null}::date, p_date_to => ${q.get("to") || null}::date,
      p_min_rate_sen => ${minRate}::bigint, p_q => ${q.get("q")?.slice(0, 60) || null},
      p_sort => ${q.get("sort") ?? "newest"}, p_limit => ${Number(q.get("limit") ?? 20)}, p_offset => ${Number(q.get("offset") ?? 0)})`;
    const day = (d: unknown) => d ? new Date(d as string).toISOString().slice(0, 10) : null;   // date → YYYY-MM-DD (URLs, keys)
    return rows.map(({ slot, ...r }) => ({ ...r, slot_date: day(r.slot_date), slot_count: (r.slots as unknown[]).length, slots: slot ? [slot] : r.slots }));
  }
  if (m === "GET" && seg[0] === "listings" && seg.length === 2) {
    const [l] = await sql`select pl.*, l.tg_message_id from public_listings pl join listings l on l.ref = pl.ref where pl.ref = ${seg[1]}`;
    if (!l) throw new HttpError(404, "Listing not found.");
    return { ...l, group_url: l.tg_message_id ? `https://t.me/${ctx.env.TG_GROUP_USERNAME}/${l.tg_message_id}` : null, tg_message_id: undefined };
  }
  if (m === "GET" && path === "/events") return await sql`select * from public_events order by starts_at limit 100`;
  if (m === "GET" && path === "/stats") {
    const [s] = await sql`select (select count(*) from listings where status = 'open')::int open_jobs,
      (select count(*) from profiles where onboarded_at is not null and erased_at is null)::int members,
      (select count(*) from listings where filled_at > now() - interval '30 days')::int filled_30d`;
    return s;
  }

  // ── me
  if (path === "/me" && m === "GET") return await profileOut(ctx, await me(ctx, req));
  if (path === "/me" && m === "PATCH") {
    const p = await me(ctx, req);
    for (const f of PROFILE_FIELDS) {
      if (!(f in b)) continue;
      const v = b[f] === "" ? null : b[f];
      await sql`update profiles set ${sql({ [f]: v })} where id = ${p.id}`;
    }
    if (b.segment) {
      const role = SEGMENT_ROLE[b.segment];
      if (!role) throw new HttpError(400, "Unknown role.");
      if (p.role && p.role !== role && p.onboarded_at) throw new HttpError(400, "Send us a message with /feedback in @GPLocumJomBot to change your role.");
      await sql`update profiles set role = ${role}::user_role, segment = ${b.segment}::segment where id = ${p.id}`;
    }
    if (b.complete) {
      if (!(await hasConsent(ctx, p.id))) throw new HttpError(400, "Please accept the privacy notice.");
      await sql`update profiles set onboarded_at = coalesce(onboarded_at, now()) where id = ${p.id} and role is not null`;
    }
    if (b.org) await upsertOrg(ctx, (await profileByTg(ctx, Number(p.tg_user_id)))!, b.org);
    return await profileOut(ctx, (await profileByTg(ctx, Number(p.tg_user_id)))!);
  }
  if (path === "/me/details" && m === "POST") {
    const p = await me(ctx, req);
    if (!(await hasConsent(ctx, p.id))) throw new HttpError(400, "Please accept the privacy notice.");
    const roles = Array.isArray(b.roles) ? b.roles.map((r: Any) => ({ role: String(r?.role ?? ""), years: String(r?.years ?? "") })) : [];
    const d = { full_name: str(b.full_name), workplace: str(b.workplace), phone: str(b.phone), email: str(b.email), mdc_no: str(b.mdc_no),
      doctor_segment: str(b.doctor_segment), roles, clinic_name: str(b.clinic_name), clinic_phone: str(b.clinic_phone), clinic_email: str(b.clinic_email) };
    await sql`select fn_submit_details(${p.id}, ${sql.json(d)})`;
    if (b.home_region_id) await sql`update profiles set home_region_id = ${Number(b.home_region_id)} where id = ${p.id}`;
    await sql`update profiles set onboarded_at = coalesce(onboarded_at, now()) where id = ${p.id}`;
    await audit(ctx, p.id, "details", "profile", p.id);
    return await profileOut(ctx, (await profileByTg(ctx, Number(p.tg_user_id)))!);
  }
  if (path === "/me/consent" && m === "POST") {
    const p = await me(ctx, req);
    for (const k of ["platform_use", "marketing", "third_party_sharing"]) {
      if (typeof b[k] === "boolean") await recordConsent(ctx, p.id, k, b[k], "web", NOTICE_VERSION);
    }
    return await profileOut(ctx, p);
  }
  if (path === "/me/export" && m === "GET") {
    const p = await me(ctx, req);
    const [r] = await sql`select fn_export_profile(${p.id}) x`;
    await audit(ctx, p.id, "export", "profile", p.id);
    return r.x;
  }
  if (path === "/me" && m === "DELETE") {
    const p = await me(ctx, req);
    const open = await sql`select ref from listings where poster_id = ${p.id} and status = 'open'`;
    await sql`select fn_erase_profile(${p.id})`;
    for (const l of open) await syncCard(ctx, l.ref);
    return { deleted: true };
  }
  if (path === "/me/listings" && m === "GET") {
    const p = await me(ctx, req);
    return await sql`select l.ref, l.status, l.kind, l.role_needed, l.clinic_name, l.posted_at, l.expires_at, l.missing_fields,
        coalesce((select json_agg(json_build_object('id', a.id, 'status', a.status, 'message', a.message, 'created_at', a.created_at, 'slot_date', a.slot_date,
            'name', pr.display_name, 'segment', pr.segment, 'mdc_no', pr.mdc_reg_no, 'apc_no', pr.apc_no, 'ca_cert_no', pr.ca_cert_no, 'rating_avg', pr.rating_avg,
            'rating_count', pr.rating_count, 'years_experience', pr.years_experience, 'specialty', pr.specialty,
            'has_cv', pr.cv_file_id is not null,
            'phone', case when a.status in ('accepted','completed') then pr.phone end,
            'reviewed', exists (select 1 from reviews r where r.application_id = a.id and r.rater_id = ${p.id}),
            'reported', exists (select 1 from risk_flags f where f.application_id = a.id and f.reporter_id = ${p.id}))
          order by a.created_at) from applications a join profiles pr on pr.id = a.applicant_id where a.listing_id = l.id), '[]') applicants,
        (select min(slot_date) from listing_slots s where s.listing_id = l.id) first_date
      from listings l where l.poster_id = ${p.id} and l.status <> 'rejected' order by l.created_at desc limit 50`;
  }
  if (path === "/me/applications" && m === "GET") {
    const p = await me(ctx, req);
    return await sql`select a.id, a.status, a.created_at, a.slot_date::text slot_date, pl.ref, pl.kind, pl.role_needed, pl.clinic_name, pl.state, pl.district, pl.area,
        pl.rate_amount_sen, pl.rate_unit, pl.rate_percent, pl.rate_note, pl.slots, pl.status listing_status,
        case when a.status in ('accepted','completed') then (select json_build_object('name', coalesce(l.contact_name, po.display_name), 'phone', po.phone, 'username', po.tg_username)
          from listings l join profiles po on po.id = l.poster_id where l.ref = pl.ref) end contact,
        exists (select 1 from reviews r where r.application_id = a.id and r.rater_id = ${p.id}) reviewed,
        exists (select 1 from risk_flags f where f.application_id = a.id and f.reporter_id = ${p.id}) reported
      from applications a join listings l on l.id = a.listing_id join public_listings pl on pl.ref = l.ref
     where a.applicant_id = ${p.id} order by a.created_at desc limit 50`;
  }

  // ── listings write
  if (m === "POST" && path === "/listings") {
    const p = await meConsented(ctx, req);
    const x: Extracted & { notes?: string } = {
      kind: b.kind, role_needed: b.role_needed, specialty: b.specialty || undefined, clinic_name: b.clinic_name || undefined,
      contact_name: b.contact_name || p.display_name || undefined, area: b.area || undefined,
      rate_amount_sen: b.rate_rm ? toSen(String(b.rate_rm)) ?? -1 : undefined, rate_unit: b.rate_unit || undefined,
      rate_percent: b.rate_percent ? String(b.rate_percent) : undefined, rate_note: b.rate_note || undefined,
      requirements: b.requirements || undefined, notes: b.notes || undefined,
      slots: Array.isArray(b.slots) ? b.slots.filter((s: Any) => /^\d{4}-\d{2}-\d{2}$/.test(s.date)).slice(0, 31) : [],
    };
    if (x.rate_amount_sen !== undefined && !(Number.isSafeInteger(x.rate_amount_sen) && x.rate_amount_sen > 0)) throw new HttpError(400, "Please enter the rate as a number.");
    if (b.state_id) {
      const [r] = await sql`select s.name state, d.name district from regions s left join regions d on d.id = ${b.district_id ?? null} and d.parent_id = s.id where s.id = ${b.state_id} and s.level = 1`;
      Object.assign(x, { state: r?.state, district: r?.district ?? undefined });
    }
    const missing = missingFields(x);
    if (missing.length) throw new HttpError(400, `Please complete: ${missing.join(", ")}.`);
    const text = [x.clinic_name, x.area, x.requirements, x.notes, x.specialty].filter(Boolean).join("\n");
    const mod = await moderateListing(`${x.role_needed} ${x.kind === "locum_vacancy" ? "locum" : x.kind} medical\n${text}`, { classifier: undefined });
    await logModeration(ctx, { type: "listing", tgUserId: Number(p.tg_user_id) }, text, mod, false);
    if (mod.decision === "reject") throw new HttpError(400, `Not published (${mod.code}). Please remove contact numbers, links or restricted requirements.`);
    const dup = await findDuplicate(ctx, p.id, x);
    if (dup) throw new HttpError(409, `You already have an open listing for that date (${dup}).`);
    const l = await createListing(ctx, p.id, x, { source: "web", status: mod.decision === "review" ? "pending_review" : "draft" });
    if (mod.decision === "review") return { ref: l.ref, status: "pending_review" };
    await publishListing(ctx, l.id);
    return { ref: l.ref, status: "open" };
  }
  if (m === "PATCH" && seg[0] === "listings" && seg.length === 2) {
    const p = await me(ctx, req);
    if (!["filled", "cancelled", "open"].includes(b.status)) throw new HttpError(400, "Unknown status.");
    await setListingStatus(ctx, seg[1], p.id, b.status, isAdmin(ctx, p));
    return { ref: seg[1], status: b.status };
  }
  if (m === "POST" && seg[0] === "listings" && seg[2] === "apply") {
    const p = await meConsented(ctx, req);
    if (!p.phone) throw new HttpError(400, "Please add your phone number in your profile first.");
    const date = typeof b.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.date) ? b.date : undefined;   // D-49
    const a = await applyToListing(ctx, seg[1], p, typeof b.message === "string" ? b.message.slice(0, 500) : undefined, date);
    return { id: a.id, status: "applied" };
  }
  if (m === "POST" && seg[0] === "applications" && seg[2] === "cv") {   // D-36: CV is delivered to the poster's Telegram, never served over the web
    const p = await me(ctx, req);
    await sendCv(ctx, seg[1], p, isAdmin(ctx, p));
    return { sent: true };
  }
  if (m === "PATCH" && seg[0] === "applications" && seg.length === 2) {
    const p = await me(ctx, req);
    if (b.status === "accepted" || b.status === "declined") await decideApplication(ctx, seg[1], p, b.status === "accepted", isAdmin(ctx, p));
    else if (b.status === "completed" || b.status === "no_show") {
      try { await markOutcome(ctx, seg[1], p.id, b.status); } catch { throw new HttpError(403, "Only an accepted applicant on your own listing can be marked."); }
    } else if (b.status === "shortlisted") {
      const r = await sql`update applications a set status = ${b.status}::app_status from listings l
          where a.id = ${seg[1]} and l.id = a.listing_id and l.poster_id = ${p.id} returning a.id`;
      if (!r.length) throw new HttpError(403, "Not your listing.");
    } else if (b.status === "withdrawn") {
      const r = await sql`update applications set status = 'withdrawn' where id = ${seg[1]} and applicant_id = ${p.id} and status in ('applied','shortlisted') returning id`;
      if (!r.length) throw new HttpError(400, "Cannot withdraw this application.");
    } else throw new HttpError(400, "Unknown status.");
    return { id: seg[1], status: b.status };
  }
  if (m === "POST" && seg[0] === "applications" && seg[2] === "report" && seg.length === 3) {   // D-58: same pipeline as the bot's /report
    const p = await me(ctx, req);
    const r = await submitReport(ctx, p, seg[1], String(b.category ?? ""), String(b.text ?? "").trim());
    if (!r.ok) throw new HttpError(400, r.msg);
    return { ref: r.ref };
  }
  if (m === "POST" && path === "/reviews") {
    const p = await me(ctx, req);
    const stars = Number(b.stars);
    if (!(stars >= 1 && stars <= 5)) throw new HttpError(400, "Choose 1 to 5 stars.");
    await sql`insert into reviews (application_id, rater_id, stars, comment) values (${b.application_id}, ${p.id}, ${stars}, ${b.comment?.slice(0, 500) || null})`;
    return { ok: true };
  }

  // ── alerts
  if (path === "/alerts" && m === "GET") {
    const p = await me(ctx, req);
    return await sql`select id, role_needed, kinds, state_ids, district_ids, min_rate_sen, active from saved_searches where profile_id = ${p.id} order by created_at`;
  }
  if (path === "/alerts" && m === "POST") {
    const p = await meConsented(ctx, req);
    const [{ n }] = await sql`select count(*)::int n from saved_searches where profile_id = ${p.id}`;
    if (n >= 5) throw new HttpError(400, "You can have up to 5 alerts.");
    const kinds = (Array.isArray(b.kinds) && b.kinds.length ? b.kinds : ["locum_vacancy", "permanent"]).filter((k: string) => ["locum_vacancy", "permanent", "available"].includes(k));
    const [r] = await sql`insert into saved_searches (profile_id, role_needed, kinds, state_ids, district_ids, min_rate_sen)
      values (${p.id}, ${b.role_needed}::role_needed, ${kinds}::listing_kind[], ${(b.state_ids ?? []).map(Number)}::int[],
              ${(b.district_ids ?? []).map(Number)}::int[], ${b.min_rate_rm ? toSen(String(b.min_rate_rm)) ?? null : null}) returning id`;
    return r;
  }
  if (seg[0] === "alerts" && seg.length === 2 && m === "DELETE") {
    const p = await me(ctx, req);
    await sql`delete from saved_searches where id = ${seg[1]} and profile_id = ${p.id}`;
    return { ok: true };
  }

  // ── events
  if (path === "/events" && m === "POST") {
    const p = await meConsented(ctx, req);
    if (!b.title || !b.starts_at || !b.organiser_name) throw new HttpError(400, "Please add the title, organiser and start time.");
    const [e] = await sql`insert into events (title, organiser_name, submitted_by, starts_at, ends_at, is_online, venue, state_id, url, fee_sen, cpd_points, description)
      values (${String(b.title).slice(0, 140)}, ${String(b.organiser_name).slice(0, 80)}, ${p.id}, ${b.starts_at}, ${b.ends_at || null}, ${!!b.is_online},
        ${b.venue || null}, ${b.state_id || null}, ${b.url || null}, ${b.fee_rm != null && b.fee_rm !== "" ? (String(b.fee_rm).trim() === "0" ? 0 : toSen(String(b.fee_rm)) ?? null) : null},
        ${b.cpd_points || null}, ${b.description?.slice(0, 800) || null}) returning id, ref`;
    for (const id of ctx.env.TG_ADMIN_IDS) await ctx.tg.send(id, `📅 New event to review: ${e.ref} · ${String(b.title).slice(0, 80)}\nUse /queue.`);
    return { ref: e.ref, status: "pending_review" };
  }

  // ── registration numbers (D-53): self-declared, saved straight to the profile / org and passed to job providers. No admin check, no queue.
  if (path === "/verifications" && m === "POST") {
    const p = await meConsented(ctx, req);
    const kinds: Record<string, string[]> = { doctor: ["apc"], ca: [], ma: [], clinic: ["kkm_reg", "ssm"], supplier: ["ssm"] };
    const myRoles = await sql`select role from profile_roles where profile_id = ${p.id}`;
    const allowed = [p.role, ...myRoles.map((r) => r.role)].flatMap((r) => kinds[r ?? ""] ?? []);
    if (!allowed.includes(b.kind)) throw new HttpError(400, "This document type does not match your role.");
    if (!b.number || String(b.number).length > 40) throw new HttpError(400, "Please enter the registration number.");
    let orgId: string | null = null;
    if (["kkm_reg", "ssm"].includes(b.kind)) {
      const [o] = await sql`select o.id from orgs o join org_members m on m.org_id = o.id where m.profile_id = ${p.id} limit 1`;
      if (!o) throw new HttpError(400, "Add your clinic or company first.");
      orgId = o.id;
    }
    const n = String(b.number).trim();
    if (b.kind === "apc") await sql`update profiles set apc_no = ${n}, apc_expiry = coalesce(${b.expiry || null}::date, apc_expiry), updated_at = now() where id = ${p.id}`;
    else if (b.kind === "ca_cert") await sql`update profiles set ca_cert_no = ${n}, updated_at = now() where id = ${p.id}`;
    else if (b.kind === "ssm") await sql`update orgs set ssm_no = ${n}, updated_at = now() where id = ${orgId}`;
    else await sql`update orgs set kkm_reg_no = ${n}, updated_at = now() where id = ${orgId}`;
    return { status: "saved" };
  }

  // ── reports (risk flags: internal, evidence-based, right of reply)
  if (path === "/reports" && m === "POST") {
    const p = await meConsented(ctx, req);
    const l = b.ref ? await cardRow(ctx, b.ref) : undefined;
    if (!l) throw new HttpError(400, "Listing not found.");
    await sql`insert into risk_flags (subject_profile_id, reporter_id, category, evidence) values (${l.poster_id}, ${p.id}, ${b.category ?? "other"}, ${String(b.evidence ?? "").slice(0, 1000) || "-"})`;
    return { ok: true };
  }

  throw new HttpError(404, "Not found.");
}

async function upsertOrg(ctx: Ctx, p: Profile, o: Any) {
  const [r] = await ctx.sql`select case when fn_has_role(${p.id}, 'clinic') then 'clinic' when fn_has_role(${p.id}, 'supplier') then 'supplier' end k`;
  if (!r?.k) throw new HttpError(400, "Only clinics and suppliers can add an organisation.");
  const [ex] = await ctx.sql`select o.id from orgs o join org_members m on m.org_id = o.id where m.profile_id = ${p.id} limit 1`;
  const vals = { name: String(o.name ?? "").slice(0, 100), ssm_no: o.ssm_no || null, kkm_reg_no: o.kkm_reg_no || null,
    supplier_category: o.supplier_category || null, region_id: o.region_id || null, address: o.address || null,
    phone: o.phone || null, email: o.email || null, website: o.website || null };
  if (!vals.name) throw new HttpError(400, "Please enter the name.");
  if (r.k === "clinic") {   // D-46: clinic name, phone, email are required + validated in SQL
    await ctx.sql`select fn_save_clinic(${p.id}, ${vals.name}, ${vals.phone}, ${vals.email})`;
    const { name: _n, phone: _p, email: _e, ...rest } = vals;
    await ctx.sql`update orgs set ${ctx.sql(rest)} where id = (select o.id from orgs o join org_members m on m.org_id = o.id where m.profile_id = ${p.id} and o.kind = 'clinic' limit 1)`;
    return;
  }
  if (ex) await ctx.sql`update orgs set ${ctx.sql(vals)} where id = ${ex.id}`;
  else {
    const [n] = await ctx.sql`insert into orgs ${ctx.sql({ ...vals, kind: r.k, created_by: p.id })} returning id`;
    await ctx.sql`insert into org_members (org_id, profile_id, is_owner) values (${n.id}, ${p.id}, true)`;
  }
}

async function profileOut(ctx: Ctx, p: Profile) {
  const c = await ctx.sql`select purpose, granted from consent_current where profile_id = ${p.id}`;
  const [org] = await ctx.sql`select o.* from orgs o join org_members m on m.org_id = o.id where m.profile_id = ${p.id} limit 1`;
  const roles = await ctx.sql`select role, years_experience years from profile_roles where profile_id = ${p.id} order by role`;
  return {
    tg_user_id: Number(p.tg_user_id), tg_username: p.tg_username, display_name: p.display_name, full_name: p.full_name, phone: p.phone,
    email: (p as Any).email, role: p.role, segment: p.segment, specialty: p.specialty, years_experience: p.years_experience, bio: (p as Any).bio,
    home_region_id: p.home_region_id, apc_expiry: p.apc_expiry, verification_status: p.verification_status,
    rating_avg: p.rating_avg, rating_count: p.rating_count, onboarded: !!p.onboarded_at, is_admin: isAdmin(ctx, p),
    consent: Object.fromEntries(c.map((r) => [r.purpose, r.granted])), org: org ?? null,
    roles: roles.map((r) => ({ role: r.role, years: Number(r.years) })), workplace: (p as Any).workplace ?? null, mdc_no: (p as Any).mdc_reg_no ?? null, apc_no: (p as Any).apc_no ?? null, ca_cert_no: (p as Any).ca_cert_no ?? null,
    details_complete: !!(p as Any).details_submitted_at,
  };
}

function str(v: unknown): string { return typeof v === "string" ? v.slice(0, 300) : v == null ? "" : String(v).slice(0, 300); }
