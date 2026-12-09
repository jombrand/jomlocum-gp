#!/usr/bin/env python3
"""Clear the join-request backlog of @MYGROUP_PLACEHOLDER as YOUR admin account (bots can't see requests sent before the bot).

Run on your own computer:
    pip install telethon
    python3 join_backlog.py            # look only: shows each request and what would happen
    python3 join_backlog.py --apply    # do it

Same screening as the bot (supabase/functions/_shared/screen.ts) plus Telegram's own flags:
  DECLINE  bot · deleted account · Telegram scam/fake label · spam words or links in name/username/bio (score ≥ 60)
  APPROVE  clean profile (score < 15)
  KEEP     unsure (score 15–59): left pending, you decide in the Telegram app
Nothing is sent anywhere except Telegram. Writes join_backlog_result.csv (Telegram ids + decision, no names).
Afterwards delete the file jomlocum_admin.session (it is a login for your account).
"""
import csv, getpass, re, sys, time
from telethon.sync import TelegramClient
from telethon.errors import FloodWaitError
from telethon.tl.functions.messages import GetChatInviteImportersRequest, HideChatJoinRequestRequest
from telethon.tl.functions.users import GetFullUserRequest
from telethon.tl.types import InputUserEmpty

GROUP = "MYGROUP_PLACEHOLDER"
SPAM = re.compile(r"(crypto|forex|btc|usdt|invest|profit|earn|loan|casino|bet|slot|promo|airdrop|bot\b|vip|signal|trader|binary|sugar|escort|xxx|onlyfans|followers|📈|💰|🎰|🔞)", re.I)
LINK = re.compile(r"(https?://|t\.me/|@\w{5,}|www\.)", re.I)

def screen(u, bio: str):
    name = f"{u.first_name or ''} {u.last_name or ''}".strip()
    if u.bot: return "DECLINE", 100, ["bot"]
    if u.deleted: return "DECLINE", 100, ["deleted_account"]
    if getattr(u, "scam", False) or getattr(u, "fake", False): return "DECLINE", 100, ["telegram_scam_or_fake"]
    score, why = 0, []
    if SPAM.search(name) or SPAM.search(u.username or ""): score += 60; why.append("spam_name")
    if bio and (SPAM.search(bio) or LINK.search(bio)): score += 60; why.append("spam_bio")
    if LINK.search(name): score += 60; why.append("link_in_name")
    if not re.search(r"[a-z]", name, re.I): score += 10; why.append("no_latin_name")   # same as bot (D-43)
    if not u.username: score += 5; why.append("no_username")
    return ("DECLINE" if score >= 60 else "APPROVE" if score < 15 else "KEEP"), score, why

def call(client, req):
    while True:
        try: return client(req)
        except FloodWaitError as e: print(f"Telegram asks to wait {e.seconds}s…"); time.sleep(e.seconds + 1)

def creds() -> tuple[int, str]:
    """API id/hash from env (set TG_API_ID / TG_API_HASH in this cmd window) or typed. Hidden prompts break Ctrl+V on Windows."""
    import os
    api_id = (os.environ.get("TG_API_ID") or input("API id: ")).strip()
    api_hash = re.sub(r"[^0-9a-fA-F]", "", os.environ.get("TG_API_HASH") or input("API hash: ")).lower()
    if not api_id.isdigit() or len(api_hash) != 32:
        sys.exit(f"API id must be digits and hash 32 hex chars (got {len(api_hash)}). Copy them again from my.telegram.org.")
    return int(api_id), api_hash

def main() -> None:
    apply = "--apply" in sys.argv
    api_id, api_hash = creds()
    with TelegramClient("jomlocum_admin", api_id, api_hash) as client:
        group = client.get_entity(GROUP)
        pending, off_date, off_user = [], None, InputUserEmpty()
        while True:
            r = call(client, GetChatInviteImportersRequest(peer=group, requested=True, limit=100, offset_date=off_date, offset_user=off_user))
            users = {u.id: u for u in r.users}
            pending += [(imp, users[imp.user_id]) for imp in r.importers]
            if len(r.importers) < 100: break
            off_date, off_user = r.importers[-1].date, client.get_input_entity(r.importers[-1].user_id)
        print(f"{len(pending)} pending join requests\n")
        rows, n = [], {"APPROVE": 0, "DECLINE": 0, "KEEP": 0}
        for imp, u in pending:
            bio = getattr(imp, "about", None) or ""
            if not bio:
                try: bio = call(client, GetFullUserRequest(u)).full_user.about or ""
                except Exception: bio = ""
            verdict, score, why = screen(u, bio)
            n[verdict] += 1
            name = f"{u.first_name or ''} {u.last_name or ''}".strip()
            print(f"{verdict:8} {score:3}  {name[:28]:28} @{u.username or '-':20} {', '.join(why) or 'clean'}")
            rows.append((u.id, verdict, score, "|".join(why)))
        print(f"\nWould approve {n['APPROVE']} · decline {n['DECLINE']} · keep {n['KEEP']} for you to check")
        if not apply:
            print("Look only. Run again with --apply to do it."); return
        if input("Type APPLY to continue: ").strip() != "APPLY": return
        for (imp, u), (_, verdict, _, _) in zip(pending, rows):
            if verdict == "KEEP": continue
            call(client, HideChatJoinRequestRequest(peer=group, user_id=u, approved=(verdict == "APPROVE")))
            time.sleep(0.5)
        with open("join_backlog_result.csv", "w", newline="") as f:
            csv.writer(f).writerows([("telegram_id", "decision", "score", "reasons"), *rows])
        print(f"Done: approved {n['APPROVE']}, declined {n['DECLINE']}, kept {n['KEEP']}. Now delete jomlocum_admin.session")

if __name__ == "__main__":
    main()
