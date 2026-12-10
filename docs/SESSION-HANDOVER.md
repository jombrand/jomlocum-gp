# Session handover · JomLocum GP (as of 10 Dec 2026)

Forked from dental `jombrand/jomlocum` (own session). Decision D-G1 in `docs/DECISIONS.md`.

## Identity
| Thing | Value |
|---|---|
| Web | https://gp.locumjom.com (GitHub Pages via Actions; DNS CNAME `gp` → jombrand.github.io done) |
| Group | @malaysiaGP (new, Topics ON, bot admin) — group id: get from `setup&phase=probe` |
| Bot | @GPLocumJomBot ("LocumJom GP"); `TG_BOT_TOKEN` already set in Supabase secrets by owner |
| Supabase | project `dudelqxvosmmtcojgeys` (Singapore, free tier) — LIVE: 0001…0019 + seed applied, vault cron_url/cron_secret, 5 pg_cron jobs, bot/api/cron deployed |
| Group id | -1005954963193 (TG_GROUP_ID set) |
| Admins | 45819230 (owner) · 1988855091 (anis, must press Start on the bot) |

## Done 10 Dec
- Supabase PAT replaced (account-wide, sees Dentopia 1 + jomlocum-gp). Function secrets set (random TG_WEBHOOK_SECRET / SESSION_SECRET / CRON_SECRET; values only in Supabase + vault).
- Migrations 0001 → seed → 0002 … 0019. 34 tables, RLS on all, 0 policies.
- setup probe ✔ · bot ✔ (webhook, commands, menu) · group PARTIAL: 10 topics created (tg_topics), rules + templates + view-only pins done.
- selftest ✔ (10 cases, dry run, Telegram stubbed). Fixed dental fixture in selftest hiring case.

## Open (owner)
1. GitHub Pages OFF → deploy-pages 404. Settings → Pages → Source **GitHub Actions**, domain `gp.locumjom.com`, Enforce HTTPS.
2. BotFather `/setprivacy` → @GPLocumJomBot → **Disable** (bot can't read group posts otherwise → intake dead).
3. Group: turn on **Approve new members** (join screening).
4. BotFather `/setdomain` → gp.locumjom.com (Login Widget).
5. ANTHROPIC_API_KEY not set → moderation = rules only (model "rules"). Optional; add as function secret for Claude classifier.
6. Bot avatar.

## Open (Claude, after owner 1)
- Re-run pages workflow (`gh api -X POST repos/jombrand/jomlocum-gp/actions/workflows/pages.yml/dispatches -f ref=main`), check site.
- Re-run `post "setup&phase=group"` → finishes DuitNow QR (photo URL = WEB_URL/duitnow.jpg; hangs → 546 while site is down), feedback pin, General directory. Idempotent (app_kv pin:*). May need 1–2 runs (150 s pg_net timeout).
- `post selftest`.

## How to operate
Same as dental: `source scripts/ops.sh` → `q`, `post`, `deploy`. Ask before live-group posts (after initial setup), bulk deletes, member data.
