#!/usr/bin/env python3
"""One-off: tag every @MYGROUP_PLACEHOLDER member who has not opened @JomLocumBot yet, so they get a notification
(mentions reach people even when the group is muted). Runs as YOUR admin account: the bot cannot list members
or tag people it has never seen, and Telegram has no @all.

    py tag_members.py                     look only: counts, nothing posted
    py tag_members.py --apply             post the reminders in General (asks you to type TAG)
    py tag_members.py --cleanup           next day: delete the reminder messages it posted

- skip_ids.txt (from the admin): Telegram ids that already opened the bot → never tagged.
- Skips bots, deleted accounts, admins and you. Batches of 50 names per message, one message every 30 s
  (about 30 min for 3,000 members). Telegram "wait" requests are respected automatically.
- Nothing is sent anywhere except Telegram. Writes tag_sent.txt (message ids only) for --cleanup.
- Afterwards delete jomlocum_admin.session (it is a login for your account).
"""
import html, os, re, sys, time
from telethon.sync import TelegramClient
from telethon.errors import FloodWaitError
from telethon.tl.types import ChannelParticipantsAdmins

GROUP = "MYGROUP_PLACEHOLDER"
BOT = "JomLocumBot"
BATCH = 50
GAP = 30
HEAD = (f"📢 <b>Reminder: 1-minute setup</b>\n"
        f"Get matching locum jobs by DM and apply in one tap. Clinics get applicants privately.\n"
        f"👉 <a href=\"https://t.me/{BOT}?start=ob_tag\">Tap here, then Start</a> · Agree · role · state. Done.\n"
        f"<i>Daftar 1 minit: tekan pautan di atas.</i>\n\n")

def creds() -> tuple[int, str]:
    api_id = (os.environ.get("TG_API_ID") or input("API id: ")).strip()
    api_hash = re.sub(r"[^0-9a-fA-F]", "", os.environ.get("TG_API_HASH") or input("API hash: ")).lower()
    if not api_id.isdigit() or len(api_hash) != 32:
        sys.exit(f"API id must be digits and hash 32 hex chars (got {len(api_hash)}). Copy them again from my.telegram.org.")
    return int(api_id), api_hash

def send(client, group, text):
    while True:
        try: return client.send_message(group, text, parse_mode="html", link_preview=False)
        except FloodWaitError as e: print(f"Telegram asks to wait {e.seconds}s…"); time.sleep(e.seconds + 2)

def main() -> None:
    apply, cleanup = "--apply" in sys.argv, "--cleanup" in sys.argv
    skip = {int(x) for x in open("skip_ids.txt").read().split() if x.strip().isdigit()} if os.path.exists("skip_ids.txt") else set()
    api_id, api_hash = creds()
    with TelegramClient("jomlocum_admin", api_id, api_hash) as client:
        group = client.get_entity(GROUP)
        if cleanup:
            ids = [int(x) for x in open("tag_sent.txt").read().split()] if os.path.exists("tag_sent.txt") else []
            for i in range(0, len(ids), 100):
                try: client.delete_messages(group, ids[i:i + 100])
                except FloodWaitError as e: time.sleep(e.seconds + 2); client.delete_messages(group, ids[i:i + 100])
            print(f"Deleted {len(ids)} reminder messages."); os.remove("tag_sent.txt") if ids else None; return
        me = client.get_me().id
        admins = {u.id for u in client.iter_participants(group, filter=ChannelParticipantsAdmins)}
        members = list(client.iter_participants(group))
        todo = [u for u in members if not (u.bot or u.deleted or u.id in admins or u.id == me or u.id in skip)]
        print(f"{len(members)} members · {len(skip)} already opened the bot · {len(admins)} admins")
        print(f"Would tag {len(todo)} members in {-(-len(todo) // BATCH)} messages (~{-(-len(todo) // BATCH) * GAP // 60} min)")
        if not apply:
            print("Look only. Run again with --apply to post."); return
        if input("Type TAG to post the reminders in General: ").strip() != "TAG": return
        sent = []
        for i in range(0, len(todo), BATCH):
            names = " ".join(f'<a href="tg://user?id={u.id}">{html.escape((u.first_name or "member")[:20])}</a>' for u in todo[i:i + BATCH])
            m = send(client, group, HEAD + names)
            sent.append(m.id)
            with open("tag_sent.txt", "w") as f: f.write("\n".join(map(str, sent)))
            print(f"posted {min(i + BATCH, len(todo))}/{len(todo)}")
            time.sleep(GAP)
        print("Done. Tomorrow run: py tag_members.py --cleanup   (then delete jomlocum_admin.session)")

if __name__ == "__main__":
    main()
