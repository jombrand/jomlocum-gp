# CLAUDE.md · LocumJom GP (× @malaysiaGP)

Malaysian GP / medical-clinic locum marketplace + verified industry database. Telegram supergroup **@malaysiaGP** (forum topics) + bot + **LocumJom** web app / Telegram Mini App act as ONE product with ONE identity (Telegram user). Owner: Simple Complex Ventures (SCV). Solo operator: Ame.
Forked 9 Dec 2026 from the dental LocumJom (jombrand/jomlocum, dental.locumjom.com); same architecture. Context + decisions: `docs/DECISIONS.md` (D-1…D-52 inherited; GP-specific from D-G1). Card/posting format: `docs/posting-rules.md`. Ops: `docs/RUNBOOK.md`.

**New session? Read `docs/SESSION-HANDOVER.md` first** (live state, open items, `scripts/ops.sh` helpers).

## Output style (owner preference)
- Caveman mode: no greetings, no filler. Headers, bullets, tables, code.
- Name the hat per section (PM / Lead Dev / DB Architect / Moderator / UI/UX / Compliance / Growth).
- Autonomous between micro-steps. Ask only for irreversible / legally exposed actions (prod deploys, bulk deletes, messages to the live group, real member data).
- Text tree of affected architecture before modifying the build. On error: pivot immediately.
- End each deliverable: Next 3 Actions (owner), Risks, KPIs affected. Cite Act + section for compliance points.

## Scope
- GP / medical clinics only, Malaysia first. Dental content is out of scope (sister product dental.locumjom.com). No retail-pharmacy or beauty content.
- `country_code` on every geo/actor row (MY active; SG/ID/BN seeded inactive).
- Roles: doctor · ma (medical assistant / PPP) · ca (clinic assistant) · clinic · supplier. Segments: medical_student, houseman, gp, specialist, locum_ma, locum_ca, clinic_provider, clinic_manager, supplier, event_organiser.
- Jobs (locum + hiring) are posted only by clinics, suppliers and event organisers (D-45); doctors / MAs / clinic assistants view, apply and post their own availability. Phone required to apply. Suppliers can't join clinics. Medical students / housemen can't be offered as locum doctors. Doctor applications/availability need APC covering the dates (Medical Act 1971 s.20, self-declared Yes/No). MA and clinic assistant: experience question only, no checks (MVP).
- Telegram topics (D-29/D-32): open → ✍️ Post Locum Job Listings · 💼 Post Hiring Ads · 🙋 Available to Work (Promote Yourself) · 🛍 Suppliers New Catalog & Promos (admin approval) · 📅 Medical Events (admin approval). View-only, bot cards (D-38) → 🩺 Find Doctor Locum Jobs · 💉 Find MA & Clinic Assistant Jobs · 📋 View Hiring Listings. Bot-only → 📌 Rules. 📰 feed dropped (D-39). Templates pinned in open topics. General = closed + visible, pinned 🧭 directory (D-31).

## Stack (lean, no server)
```
supabase/migrations/0001_init.sql   schema + rules (triggers) + functions; 0002_cron.sql (Supabase only)
supabase/seed/                      my_districts.csv → seed.sql (tools/gen_seed.py); demo.sql (local only)
supabase/tests/rules.sql            SQL rule tests
supabase/functions/                 Deno Edge Functions: bot (webhook), api (web/Mini App REST), cron
  _shared/                          env db tg auth geo extract moderate claude card copy screen service runtime
  tests/                            shared.test.ts (unit) · e2e.test.ts (real PG + fake Telegram)
  dev.ts                            local server: /api /bot /cron on :8787
web/                                Vite + React (no router lib) → static dist → any HTTPS host; Mini App + browser
scripts/                            test_all.sh · test_sql.sh · setup_telegram.ts
tools/                              gen_seed.py · build_eval.py · run_eval.ts
eval/                               intake_eval.jsonl (REDACTED or synthetic only)
```
- Raw Bot API (no grammY): fewer deps, deterministic tests via injected fetch.
- DB access: postgres.js over `SUPABASE_DB_URL` (pooler, `prepare:false`). Business rules in SQL; TS orchestrates.
- No microservices, no extra SaaS. Payments (Phase 3): ToyyibPay / Billplz, MYR.

## Non-negotiables in code
- **Money = `bigint` sen, string-parsed (`toSen`). Never float.** Percent = `numeric(5,2)`.
- **Security:** RLS on every table, zero anon/authenticated policies; only functions touch data. Verify webhook secret header; verify Mini App initData / Login Widget HMAC, reject `auth_date` > 24 h; session token HMAC (7 d). Never ship keys in `web/`.
- **Public reads** only via `public_listings` / `public_events` / `search_listings()` (no phone/email/raw_text/poster ids).
- **Copy:** professional simple English. Privacy notice EN + BM (PDPA 2010 s.7(3)).
- **Rate:** a number is mandatory; amount is poster's choice. Never flag/reject on amount (Competition Act 2010 s.4). "Negotiable" alone → ask for a number.
- **Moderation:** regex prefilter (MyKad/patient → R4; spam → R2; abuse → R9; phones/links stripped) → Claude `claude-haiku-5-5` (effort low, JSON schema; Haiku 5.5 rejects `temperature`) → approve (≥0.85, no flags) / reject R-code / review. Log every call to `moderation_log`. Send redacted text only. R8 set by system only.
- **No patient data ever** (PDPA s.40 sensitive data).
- **Consent:** 3 separate opt-ins; `consent_log` append-only with `basis` (explicit | conduct). Marketing + third-party default OFF.
- **Contact:** Phase B — numbers stripped from cards; contact exchanged by the bot only after the poster accepts.
- **Cards:** `card.ts` renders `docs/posting-rules.md §D`; refs V/P/A/E; status edited in place, never reposted; topic via `message_thread_id`.
- **Telegram:** DM only users who started the bot (`tg_started_bot`); Tg client paces ≤30 msg/s; alerts ≤5/day/user (SQL).
- **Risk flags / reviews:** internal flags only; review comments admin-moderated (Defamation Act 1957).

## Data handling
- `data/`, `ChatExport_*` contain member names + phones. **Never commit. Never send raw to any API.** `tools/build_eval.py` redacts before writing.
- Run Python with `python3 -I`.

## Testing
- `./scripts/test_all.sh` = SQL rules (19) + unit (19) + backfill (1) + e2e (full bot/api/cron flow). Must pass before deploy.
- Intake eval ≥90% field accuracy (`deno run -A tools/run_eval.ts`) on the real redacted set before `INTAKE_DRY_RUN=false`.

## Placeholders (replace when known)
Bot username (`TG_BOT_USERNAME`), admin ids (`TG_ADMIN_IDS`), group chat id, web domain (`WEB_URL`), Supabase project ref, privacy URL.
