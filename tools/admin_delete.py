#!/usr/bin/env python3
"""Delete old group messages as YOUR admin account (bots can't delete posts older than 48 h).

Run on your own computer, once:
    pip install telethon
    python3 admin_delete.py delete_ids.txt

- delete_ids.txt: one message id per line (from the JomLocum backfill plan; ids only, no content).
- You'll be asked for an API id + hash (create once at https://my.telegram.org → API development tools),
  then your phone number and the login code Telegram sends you. Nothing is sent anywhere except Telegram.
- Afterwards delete the file jomlocum_admin.session (it is a login for your account).
"""
import getpass, sys, time, re
from telethon.sync import TelegramClient
from telethon.errors import FloodWaitError

GROUP = "MYGROUP_PLACEHOLDER"

def creds() -> tuple[int, str]:
    """API id/hash from env (set TG_API_ID / TG_API_HASH in this cmd window) or typed. Hidden prompts break Ctrl+V on Windows."""
    import os
    api_id = (os.environ.get("TG_API_ID") or input("API id: ")).strip()
    api_hash = re.sub(r"[^0-9a-fA-F]", "", os.environ.get("TG_API_HASH") or input("API hash: ")).lower()
    if not api_id.isdigit() or len(api_hash) != 32:
        sys.exit(f"API id must be digits and hash 32 hex chars (got {len(api_hash)}). Copy them again from my.telegram.org.")
    return int(api_id), api_hash

def main() -> None:
    ids = [int(x) for x in open(sys.argv[1] if len(sys.argv) > 1 else "delete_ids.txt").read().split() if x.strip().isdigit()]
    print(f"{len(ids)} messages to delete from @{GROUP}")
    if input("Type DELETE to continue: ").strip() != "DELETE":
        return
    api_id, api_hash = creds()
    done = 0
    with TelegramClient("jomlocum_admin", api_id, api_hash) as client:
        group = client.get_entity(GROUP)
        for i in range(0, len(ids), 100):
            chunk = ids[i:i + 100]
            while True:
                try:
                    client.delete_messages(group, chunk, revoke=True)
                    break
                except FloodWaitError as e:
                    print(f"Telegram asks to wait {e.seconds}s…"); time.sleep(e.seconds + 1)
            done += len(chunk)
            print(f"deleted {done}/{len(ids)}")
    print("Done. Now delete the file jomlocum_admin.session")

if __name__ == "__main__":
    main()
