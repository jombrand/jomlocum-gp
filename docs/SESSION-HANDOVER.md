# Session handover · JomLocum GP (as of 9 Dec 2026)

Forked from dental `jombrand/jomlocum` (own session). Decision D-G1 in `docs/DECISIONS.md`.

## Identity
| Thing | Value |
|---|---|
| Web | https://gp.locumjom.com (GitHub Pages via Actions; DNS CNAME `gp` → jombrand.github.io done) |
| Group | @malaysiaGP (new, Topics ON, bot admin) — group id: get from `setup&phase=probe` |
| Bot | @GPLocumJomBot ("LocumJom GP"); `TG_BOT_TOKEN` already set in Supabase secrets by owner |
| Supabase | project `dudelqxvosmmtcojgeys` (Singapore, free tier) — EMPTY, nothing applied yet |
| Admins | 45819230 (owner) · 1988855091 (anis, must press Start on the bot) |

## Blockers (owner)
1. Supabase token in the environment (`api.supabase.com` network secret) must be an account-wide PAT that sees this project. Test: `source scripts/ops.sh; q "select 1"` → `[{"?column?":1}]`, not "privileges".
2. GitHub repo Settings → Pages → Source **GitHub Actions**, custom domain `gp.locumjom.com`, Enforce HTTPS. First pages run failed only because Pages was off → re-run.
3. BotFather `/setdomain` → @GPLocumJomBot → gp.locumjom.com.

## Deploy checklist (Claude, once unblocked) — owner already approved "run full deploy"
1. `./scripts/test_all.sh` green (19 SQL + 45 Deno).
2. Apply migrations in order: 0001_init → seed/seed.sql → 0002_cron … 0019 (same order as scripts/test_all.sh, plus 0002_cron which is Supabase-only). Before 0002: vault secrets
   `select vault.create_secret('https://dudelqxvosmmtcojgeys.supabase.co/functions/v1/cron','cron_url');` and `cron_secret` = CRON_SECRET.
3. Function secrets (generate random): TG_WEBHOOK_SECRET, SESSION_SECRET, CRON_SECRET. Set: TG_BOT_USERNAME=GPLocumJomBot, TG_GROUP_USERNAME=malaysiaGP, TG_ADMIN_IDS=45819230,1988855091, WEB_URL=https://gp.locumjom.com, PRIVACY_URL=https://gp.locumjom.com/#/privacy, INTAKE_DRY_RUN=false, JOIN_DRY_RUN=false. TG_GROUP_ID after probe.
4. `deploy bot api cron`.
5. `post "setup&phase=probe"` → group id → set TG_GROUP_ID → redeploy → `setup&phase=bot` (webhook, commands, menu) → `setup&phase=group` (topics, pins, templates, directory, QR). New empty group: owner OK'd.
6. Re-run pages workflow (`gh workflow run pages.yml --repo jombrand/jomlocum-gp`), check https://gp.locumjom.com, `post selftest`.
7. Bot avatar: owner to supply (dental one is a tooth).

## How to operate
Same as dental: `source scripts/ops.sh` → `q`, `post`, `deploy`. Ask before live-group posts (after initial setup), bulk deletes, member data.
