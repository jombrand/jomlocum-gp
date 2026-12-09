#!/usr/bin/env python3
"""D-38: remove the raw backfill FORWARDS the bot made on 7 Dec (05:51-06:08 UTC) in the view-only topics,
so 🩺 / 🧑‍⚕️ / 📋 / 🙋 show only standard bot cards. Runs as YOUR admin account (the bot did not record their ids).

    pip install telethon
    python3 cleanup_forwards.py            # look only: counts per topic, nothing deleted
    python3 cleanup_forwards.py --apply    # delete them (asks you to type DELETE)
    python3 cleanup_forwards.py --only converted_keys.txt [--apply]
        # D-41: delete ONLY forwards that now have a card (or were duplicates); keys = "<unix time>,<sender id>" per line

Matches ONLY: messages in those topics, sent by @JomLocumBot, that are forwards. Cards, pins and member posts are never touched.
Reuses jomlocum_admin.session if you still have it. Delete that file when finished.
"""
import getpass, sys, time, re
from telethon.sync import TelegramClient
from telethon.errors import FloodWaitError

GROUP = "MYGROUP_PLACEHOLDER"
BOT_ID = 9022126660
TOPICS = {32603: "🩺 Doctor", 32605: "🧑‍⚕️ Clinic Assistant", 32610: "📋 Hiring", 32607: "🙋 Available"}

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
    only = None
    if "--only" in sys.argv:
        only = {tuple(map(int, l.split(","))) for l in open(sys.argv[sys.argv.index("--only") + 1]) if "," in l}
        print(f"limited to {len(only)} converted posts")
    only_dates = {t for t, _ in only} if only else set()
    api_id, api_hash = creds()
    with TelegramClient("jomlocum_admin", api_id, api_hash) as client:
        group = client.get_entity(GROUP)
        found: dict[int, list[int]] = {}
        for tid, label in TOPICS.items():
            fwds = [m for m in client.iter_messages(group, reply_to=tid) if m.sender_id == BOT_ID and m.fwd_from is not None]
            def hit(m) -> bool:
                if only is None: return True
                t, u = int(m.fwd_from.date.timestamp()), getattr(m.fwd_from.from_id, "user_id", 0)
                return (t, u) in only or (not u and t in only_dates)  # sender hid forwards → match on date
            ids = [m.id for m in fwds if hit(m)]
            found[tid] = ids
            hidden = sum(1 for m in fwds if not getattr(m.fwd_from.from_id, "user_id", 0))
            print(f"{label:14} {len(ids):4} match / {len(fwds):4} bot forwards in topic ({hidden} hidden sender)")
        total = sum(len(v) for v in found.values())
        print(f"TOTAL {total}")
        if not apply or not total:
            print("Look-only run. Re-run with --apply to delete."); return
        if input("Type DELETE to remove them: ").strip() != "DELETE":
            return
        done = 0
        ids = [i for v in found.values() for i in v]
        for i in range(0, len(ids), 100):
            chunk = ids[i:i + 100]
            while True:
                try:
                    client.delete_messages(group, chunk, revoke=True); break
                except FloodWaitError as e:
                    print(f"Telegram asks to wait {e.seconds}s…"); time.sleep(e.seconds + 1)
            done += len(chunk); print(f"deleted {done}/{total}")
    print("Done. Now delete the file jomlocum_admin.session")

if __name__ == "__main__":
    main()
