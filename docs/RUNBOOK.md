# Runbook · go-live in ~60 minutes

## 0. Accounts (owner)
1. **BotFather**: `/newbot` → name "JomLocum", username e.g. `JomLocumBot` → copy token. `/setdomain` → your web domain (needed for the browser Login Widget). `/setjoingroups` Enable. `/setprivacy` **Disable** (bot must read posts in ✍️).
2. **Supabase**: new project, region **Singapore (ap-southeast-1)**. Note project ref + DB password.
3. **Web host**: any static HTTPS host (cPanel, Cloudflare Pages, Netlify). Domain e.g. `app.jomlocum.my`.
4. **Anthropic** API key (optional at first; without it moderation runs on rules only and uncertain posts go to `/queue`).

## 1. Telegram group settings (app only — no API for these)
On @MYGROUP_PLACEHOLDER → Edit:
- Group type: **Public**, link `MYGROUP_PLACEHOLDER` (anyone can view).
- **Approve new members: ON** (Join requests).
- **Topics: ON**.
- Permissions → Slow mode **30s**. Chat history for new members: **Visible**.
- Administrators → add the bot with: Delete messages, Ban users, Invite users via link, Pin messages, Manage topics.
- Turn OFF any old anti-spam bots that delete messages (avoid double handling).

## 2. Database
```bash
supabase link --project-ref <ref>
supabase db push                    # applies 0001_init.sql + 0002_cron.sql
psql "$SUPABASE_DB_URL" -f supabase/seed/seed.sql
```
Then in SQL editor (Vault secrets used by cron):
```sql
select vault.create_secret('https://<ref>.supabase.co/functions/v1/cron', 'cron_url');
select vault.create_secret('<random 32+ chars>', 'cron_secret');
```

## 3. Function secrets + deploy
```bash
supabase secrets set TG_BOT_TOKEN=... TG_BOT_USERNAME=JomLocumBot TG_WEBHOOK_SECRET=$(openssl rand -hex 24) \
  TG_GROUP_ID=-100xxxxxxxxxx TG_GROUP_USERNAME=MYGROUP_PLACEHOLDER TG_ADMIN_IDS=<your tg id> \
  SESSION_SECRET=$(openssl rand -hex 32) CRON_SECRET=<same as vault cron_secret> \
  WEB_URL=https://app.jomlocum.my PRIVACY_URL=https://app.jomlocum.my/#/privacy \
  INTAKE_DRY_RUN=true ANTHROPIC_API_KEY=...
supabase functions deploy bot --no-verify-jwt
supabase functions deploy api --no-verify-jwt
supabase functions deploy cron --no-verify-jwt
```
(`--no-verify-jwt`: these endpoints verify Telegram HMAC / webhook secret / cron secret themselves; no anon key is shipped.)
Group chat id: forward a group message to @userinfobot, or call `getUpdates` before setting the webhook.
Your Telegram id: message @userinfobot.

## 4. Telegram auto-setup
```bash
export TG_BOT_TOKEN=... TG_GROUP_ID=... DB_URL="$SUPABASE_DB_URL" TG_WEBHOOK_SECRET=<same> \
  WEBHOOK_URL=https://<ref>.supabase.co/functions/v1/bot WEB_URL=https://app.jomlocum.my
deno run -A scripts/setup_telegram.ts            # dry run
deno run -A scripts/setup_telegram.ts --apply    # topics, closes bot-only topics, pins rules, commands, menu button, webhook
```
Existing topics you want to keep: pass `TOPIC_DENTIST=<thread id>` etc. (thread id = number in a message link `t.me/MYGROUP_PLACEHOLDER/<thread>/<msg>`).
BotFather → `/newapp` (optional) to list the Mini App; the menu button is already set by the script.

## 5. Web app
```bash
cd web && cp .env.example .env    # VITE_API_URL=https://<ref>.supabase.co/functions/v1/api, VITE_BOT_USERNAME, VITE_GROUP_USERNAME
npm ci && npm run build           # upload web/dist/* to the host
```

## 6. Phase gates
| Gate | Check | Then |
|---|---|---|
| Dry run (≥3 days) | `INTAKE_DRY_RUN=true`; review `moderation_log` (`select decision, rejection_code, extracted from moderation_log order by id desc limit 50`) | build real eval: `python3 -I tools/build_eval.py data/export.json 200` → `deno run -A tools/run_eval.ts --label` → hand-review → `run_eval.ts` |
| Go live | eval ≥90%, `./scripts/test_all.sh` green, owner OK | `supabase secrets set INTAKE_DRY_RUN=false` → announce in group, DM top-20 posters |

## 7. Daily ops (5 min)
- Bot DM `/queue` → approve/reject reviews, events, verifications. `/stats` → weekly KPIs.
- Strikes/bans automatic; unban: Telegram app + `delete from banned_tg_users where tg_user_id=…; update profiles set banned_at=null, strikes=0 where tg_user_id=…`.
- DSR (PDPA s.30/s.34): users self-serve export/delete (`/privacy`, web Privacy page). Manual requests: `select fn_export_profile(id)` / `select fn_erase_profile(id)`; answer ≤21 days.
- Breach: notify Commissioner ≤72 h; affected users ≤7 days if significant harm (PDPA Amendment 2024 s.12B).

## 8. Local dev
```bash
./scripts/test_all.sh                                      # needs local Postgres 16 + Deno 2
DB_URL=postgres://postgres:postgres@localhost:5432/jl_e2e deno run -A supabase/functions/dev.ts   # :8787
cd web && VITE_API_URL=http://localhost:8787/api npm run dev                                     # :5173
curl "localhost:8787/dev/session?tg=<id>"                  # local session token → localStorage jl_token
```

## Backfill move (D-32)
1. `deno run -A tools/backfill_moves.ts data/result.json --today YYYY-MM-DD` → `data/backfill_moves.sql` (ids only) → run it on prod (table `backfill_actions`).
2. pg_cron `jl-backfill` (every minute) runs `fn_call_cron('backfill_move&deletes=0')`: the bot forwards ≤20 open listings/min into their topics.
3. Bots can't delete posts older than 48 h. When forwards are done, export all ids from `backfill_actions` (forwarded originals + deletes) to `delete_ids.txt`
   and the owner runs `python3 tools/admin_delete.py delete_ids.txt` on their own computer (their admin account, Telethon). Then delete `jomlocum_admin.session`.
4. `select cron.unschedule('jl-backfill')`.

## Members (D-34)
- Admin DM commands: `/member <id|@user>` · `/ban <id|@user> [reason]` · `/unban` · `/mute <id> [hours]` · `/unmute` · `/joins` (open requests with ✅ ⛔ 🚫).
- Auto: bots/spam declined; humans get role pick + tooth captcha; 3 strikes (R2/R4/R9) = ban; no answer in 24 h = declined (they can ask again).
- `JOIN_DRY_RUN=false` turns join screening live independently of `INTAKE_DRY_RUN`.
- Backlog (requests older than the bot): `python3 tools/join_backlog.py` (look) → `--apply`. Delete `jomlocum_admin.session` after.

## Onboarding campaign (D-37) + CV (D-36)
- Preview announcement to admins: `post announce_onboard` (q.sh). Post + pin in General (owner OK only): `post "announce_onboard&confirm=yes"`. Sent once (audit_log guard).
- Funnel: `/stats` in bot DM → group_members, started_bot, members (onboarded), with_phone, with_cv, via_onboard_links.
- CV: `/cv` in bot. Admin can pull any applicant CV from 📄 View CV. Erasure clears it (trigger t_cv_erase).
- Deploy order: migration 0009 → functions bot/api/cron → merge to main (web via Pages).
