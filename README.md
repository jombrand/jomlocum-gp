# JomLocum × @MYGROUP_PLACEHOLDER

Free medical locum & jobs platform for Malaysia. The Telegram group stays the main channel; the bot and the JomLocum web app / Mini App sit on the same database, so both act as one.

## What it solves
| Pain | How |
|---|---|
| Clinics struggle to find locums | Post in any format in ✍️ → standard card in the right topic in seconds → alerts DM matching locums → applicants arrive by DM with Accept/Decline |
| Locums miss jobs near them | 🔔 alerts by role + state/district (+ own min RM), ≤5 DMs/day; auto-created at sign-up for home state |
| Scrolling mega-threads | Topics by role, standard cards + hashtags, bot 🔎 Find Jobs (role → state), web filters/sort (date, rate, area, district, text) |
| Spam, bots, unrelated posts | Join-request screening + captcha, closed topics, regex + Claude moderation, strikes → ban |
| Trust | Verified ✓ (MMC/APC, KKM Act 586, SSM), two-way reviews, APC checks in DB |

## Architecture
```
Telegram @MYGROUP_PLACEHOLDER (public supergroup, topics, join approval)
 ├─ ✍️ Post Locum Job Listings · 💼 Post Hiring Ads (members) ──webhook──► fn bot ─► moderate (regex → Claude Haiku 5.5) ─► Postgres
 │                                                  └─► card → 🩺 / 🧑‍⚕️ / 🙋 / 📋 topic · raw deleted · poster DM / deep link
 ├─ join request ─► fn bot ─► screen ─► DM role + 🩺 captcha ─► approve/decline
 └─ DM bot: menu · Find Jobs · Alerts · Post · My Listings · Apply relay · /queue (admin)
JomLocum web / Mini App (static, Vite+React) ─HTTPS + Telegram auth─► fn api ─► Postgres
pg_cron ─► fn cron: */15 expiry + card edits + alert flush + cleanup + review prompts · daily APC + events calendar
Postgres (Supabase SG): RLS deny-all; rules in triggers; public_listings / search_listings for public reads
```

## Repo
```
supabase/migrations   0001_init.sql (schema, triggers, functions) · 0002_cron.sql (Supabase)
supabase/seed         my_districts.csv → seed.sql (176 regions) · demo.sql (local only)
supabase/tests        rules.sql (18 SQL rule tests)
supabase/functions    _shared/ · bot/ · api/ · cron/ · tests/ (unit + e2e) · dev.ts
web/                  JomLocum app (Jobs, Job, Post, My jobs, Alerts, Events, Profile, Privacy)
scripts/              test_all.sh · test_sql.sh · setup_telegram.ts
tools/                gen_seed.py · build_eval.py · run_eval.ts
docs/                 DECISIONS · posting-rules · RUNBOOK · privacy notices EN/BM · HANDOVER-v1
```

## Quick start
```bash
./scripts/test_all.sh            # Postgres 16 + Deno 2 required
```
Deploy: `docs/RUNBOOK.md`.

## Monetisation hooks (built in, not switched on)
Detailed verified profiles (role, segment, state, specialty, experience, verification) + `third_party_sharing` / `marketing` consents → targeted reach for suppliers and event organisers without selling raw data. `orders` table ready for MYR sen + SST + LHDN e-Invoice fields (Phase 3).
