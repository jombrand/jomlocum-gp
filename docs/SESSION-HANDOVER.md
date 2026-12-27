# Session handover · LocumJom GP (as of 10 Dec 2026)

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

## Status 10 Dec (end of session)
- LIVE: Supabase, bot, web (gp.locumjom.com, privacy v3), group setup complete incl. DuitNow QR (bundled bytes, _shared/duitnow_qr.ts). Selftest ✔. Avatar set (brand/).
- TLS: phone in MY loads clean; Supabase (SG) pg_net still 'SSL peer certificate not OK' at 15:45 UTC (cert valid LE YR2 chain). No longer blocks anything.

## Final sweep 10 Dec 16:45 UTC
- 0 function errors (8 h), cron 200s, anon/authenticated: 0 grants, no secrets in web/, 48/48 tests. Web + bot branded GP LocumJom, Dental cross-link on jobs page. Dev phase CLOSED → activation + marketing.
- Dev backlog (not blocking): ANTHROPIC_API_KEY (Claude moderation), first live post→apply→accept run (needs non-admin account; admins' group posts are ignored by design), Phase 3 payments (ToyyibPay/Billplz).

## Open (owner)
- **F0007 + 0025 + phone nudge LIVE 27 Dec** (owner OK): migrations 0025 (revoke exec: anon/auth 0/29) + 0026, bot v14 / api v13 / cron v17→18, smoke: api 200, 413 on >100 KB, bot 200, tick 200, selftest ok, webhook clean. main/web NOT merged (dental asked): web No-show badge pending next main merge.
- **D-58b LIVE 15 Dec**: migration 0023 (restriction blocks promos/events), bot v13 / api v12 / cron v17, selftest ok.
- **D-58 LIVE 15 Dec** (owner OK in GP session): migration 0022, bot v12 / api v11 / cron v16, main 50d16ad → Pages (privacy v4 live), setup phase=group (Rules rule 7, Feedback pin 🚩 Report a member, /report command), selftest ok.
- **D-57 LIVE 14 Dec** (owner OK): migration 0021 applied, bot v11 / api v10 / cron v15, setup phase=group re-run (Rules pin edited in place: spam = instant ban). Owner to smoke-test with a non-admin account.
1. ✔ Both admins started the bot.
- Brand: LocumJom (D-G3), GP LocumJom / Dental LocumJom, cross-marketing (D-G2). Dental session notified to mirror.
2. Smoke test: post the ✍️ template once → card in 🩺 → apply from a 2nd account → accept.
3. ✔ Short onboarding announcement posted + pinned with notification in General (msg 39, 10 Dec 16:20 UTC). Full version unused.
4. Optional: ANTHROPIC_API_KEY function secret (moderation is rules-only now).
5. Copy name mismatch: group title "Malaysia GP Locum/Vacancies/Offers" vs copy "Malaysia GP & Medical Locum". Pick one.
6. 💬 topic: QR pinned after feedback pin → QR shows as top pin. Re-pin the feedback message by hand if the button should be on top.

## Sync with dental
GP mirrors dental decisions. Dental repo jombrand/jomlocum (read-only clone: `git clone https://github.com/jombrand/jomlocum`). Last synced: D-54 (dental 0bf6cc1, branch claude/magical-allen-seksps). Port = `git diff` → `patch -p1 -F3` → fix rejects + MDC→MMC, DSA→CA/MA, dental→medical, Dental Act→Medical Act 1971.

## How to operate
Same as dental: `source scripts/ops.sh` → `q`, `post`, `deploy`. Ask before live-group posts (after initial setup), bulk deletes, member data.
