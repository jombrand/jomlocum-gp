#!/usr/bin/env python3
"""D-41: build data/backfill_cards.json (rows for table backfill_cards) from the export + the forwarded id list.
Output stays in data/ (gitignored: member names + post text). Usage: python3 -I tools/backfill_cards_rows.py"""
import json, re
ex = json.load(open("data/result.json"))
fwd = {int(r["msg_id"]): r["topic"] for r in json.load(open("data/fwd_ids.json"))}
def flat(t):
    return t if isinstance(t, str) else "".join(x if isinstance(x, str) else x.get("text", "") for x in t)
rows, miss = [], 0
for m in ex["messages"]:
    if m.get("id") not in fwd: continue
    fid = re.fullmatch(r"user(\d+)", str(m.get("from_id", "")))
    body = (flat(m.get("text", "")) or flat(m.get("caption", ""))).strip()
    if not fid or not body: miss += 1; continue
    rows.append({"msg_id": m["id"], "topic": fwd[m["id"]], "sender_tg": int(fid.group(1)), "sender_name": (m.get("from") or "")[:60],
                 "body": body[:4000], "posted_at": m.get("date")})
json.dump(rows, open("data/backfill_cards.json", "w"), ensure_ascii=False)
print(f"rows {len(rows)} · skipped (no user id/text) {miss} · not found {len(fwd) - len(rows) - miss}")
