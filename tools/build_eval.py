#!/usr/bin/env python3
"""Build the REDACTED intake eval set from data/export.json (Telegram export converted by html_to_json.py).

PII rule (CLAUDE.md): export.json holds member names + phones. This script never prints raw text, strips
phones/emails/links/IC numbers/names BEFORE writing, and writes only eval/intake_eval.jsonl (safe to commit).
Labels: the regex extractor's guess is pre-filled as `expected`; a human must review every row
(set "reviewed": true) before it counts. Run:  python3 -I tools/build_eval.py data/export.json 200
"""
import json, random, re, sys, pathlib

PHONE = re.compile(r"(?:\+?6?0\s?1\d[\s\-]?\d{3,4}[\s\-]?\d{4})|(?:\+?6?0[3-9][\s\-]?\d{3,4}[\s\-]?\d{4})")
EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+")
LINK = re.compile(r"https?://\S+|wa\.me/\S+|t\.me/\S+|@\w{4,}")
MYKAD = re.compile(r"\b\d{6}-?\d{2}-?\d{4}\b")
NAME = re.compile(r"\b(Dr\.?|Doctor|Cik|Puan|Pn\.?|En\.?|Encik|Mr\.?|Ms\.?|Mrs\.?|Mdm\.?)\s+[A-Z][a-zA-Z'\-]+(?:\s[A-Z][a-zA-Z'\-]+)?")

def redact(t: str) -> str:
    t = MYKAD.sub("[IC]", t)
    t = PHONE.sub("[PHONE]", t)
    t = EMAIL.sub("[EMAIL]", t)
    t = LINK.sub("[LINK]", t)
    return NAME.sub(lambda m: m.group(1) + " [NAME]", t)

def bucket(t: str) -> str:
    l = t.lower()
    if re.search(r"\bdsa\b|assistant", l): return "ca"
    if re.search(r"ortho|endo|perio|prostho|specialist|oral surg", l): return "specialist"
    if re.search(r"full.?time|part.?time|permanent|hiring|vacanc", l): return "permanent"
    if len(re.findall(r"\b\d{1,2}\s?(?:/|-|\s)(?:\d{1,2}|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)", l)) >= 2: return "multi_date"
    if not re.search(r"rm\s?\d|\d\s?%", l): return "no_rate"
    return "gp"

def main():
    src, n = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 200
    msgs = json.load(open(src, encoding="utf-8"))
    msgs = [m for m in msgs if isinstance(m.get("text"), str) and len(m["text"]) > 40 and re.search(r"locum|ca|doctor|hiring|klinik|clinic", m["text"], re.I)]
    random.seed(42)
    by = {}
    for m in msgs: by.setdefault(bucket(m["text"]), []).append(m)
    per = max(1, n // max(1, len(by)))
    picked = [m for b in by.values() for m in random.sample(b, min(per, len(b)))][:n]
    out = pathlib.Path(__file__).resolve().parent.parent / "eval" / "intake_eval.jsonl"
    with out.open("w", encoding="utf-8") as f:
        for i, m in enumerate(picked):
            f.write(json.dumps({"id": i, "bucket": bucket(m["text"]), "date": str(m.get("date", ""))[:10],
                                "text": redact(m["text"]), "expected": None, "reviewed": False}, ensure_ascii=False) + "\n")
    print(f"wrote {len(picked)} redacted rows to {out} ({', '.join(f'{k}:{len(v)}' for k, v in by.items())})")

if __name__ == "__main__":
    main()
