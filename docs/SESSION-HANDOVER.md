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
- setup probe ✔ · bot ✔ (webhook, commands, menu) · group ✔ except DuitNow QR (needs Pages): 10 topics, rules, templates, view-only, feedback, General directory pinned.
- D-53/D-54 ported from dental (no admin verification; job provider + applicant verify; disclaimer; privacy v3). Migration 0020 applied, functions redeployed, rules pin edited in place.
- selftest ✔ (10 cases, dry run, Telegram stubbed). Fixed dental fixture in selftest hiring case.

## Open (owner)
1. TLS cert for gp.locumjom.com NOT valid yet (10 Dec 15:20 UTC: Supabase pg_net → 'SSL peer certificate not OK'; http:// serves 200, no redirect). Pages on + main merged + pages build ✔. Wait for GitHub cert, then tick Enforce HTTPS; if stuck >24 h remove + re-add custom domain. Check: `q "select net.http_get('https://gp.locumjom.com/duitnow.jpg')"` → status 200.
2. ✔ BotFather privacy disabled · ✔ Approve new members on (probe clean).
4. BotFather `/setdomain` → gp.locumjom.com (Login Widget).
5. ANTHROPIC_API_KEY not set → moderation = rules only (model "rules"). Optional; add as function secret for Claude classifier.
6. Bot avatar.

## Open (Claude, after owner 1)
- Re-run pages workflow (`gh api -X POST repos/jombrand/jomlocum-gp/actions/workflows/pages.yml/dispatches -f ref=main`), check site.
- After cert: `post "setup&phase=group"` → only the DuitNow QR is left (URL first, then fallback: function downloads + multipart upload). Idempotent (app_kv pin:*).
- `post selftest`.

## Sync with dental
GP mirrors dental decisions. Dental repo jombrand/jomlocum (read-only clone: `git clone https://github.com/jombrand/jomlocum`). Last synced: D-54 (dental 0bf6cc1, branch claude/magical-allen-seksps). Port = `git diff` → `patch -p1 -F3` → fix rejects + MDC→MMC, DSA→CA/MA, dental→medical, Dental Act→Medical Act 1971.

## How to operate
Same as dental: `source scripts/ops.sh` → `q`, `post`, `deploy`. Ask before live-group posts (after initial setup), bulk deletes, member data.
