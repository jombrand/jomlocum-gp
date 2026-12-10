# Posting rules v2.0 (Phase B: bot live)

`supabase/functions/_shared/card.ts` must render these formats exactly (snapshot test in `tests/shared.test.ts`).

## A. Topics (D-29)
| Topic | Who posts | Content |
|---|---|---|
| 📌 Rules & How to Post | admin | pinned rules (`copy.ts PINNED_RULES`) |
| ✍️ Post Locum Job Listings | **members** | locum openings, any format or pinned template → V card; raw deleted |
| 🩺 Find Doctor Locum Jobs | bot (closed to members, D-38) | V cards (doctor) |
| 🧑‍⚕️ Find Clinic Assistant Locum Jobs | bot (closed to members, D-38) | V cards (Clinic Assistant) |
| 🙋 Available to Work (Promote Yourself) | **members** | availability posts → A cards in the same topic |
| 💼 Post Hiring Ads | **members** | permanent / part-time openings → P card; raw deleted |
| 📋 View Hiring Listings | bot (closed to members, D-38) | P cards, header "💼 HIRING DOCTOR|MEDICAL ASSISTANT|CLINIC ASSISTANT" |
| 🛍 Suppliers New Catalog & Promos | **members** (non-doctor/Clinic Assistant) | admin approval → bot reposts as S-ref promo (links kept) |
| 📅 Medical Events | bot | E cards + pinned calendar (legacy "Medical Courses & Events" closed) |

Templates (tap-to-copy) pinned in each open topic: `copy.ts TEMPLATES`.

## B. What a post needs
role · date(s) + time (locum) · state/area · **rate as a number** · clinic name · contact name.
Missing → bot asks with buttons. Phone numbers, links and emails are removed (contact goes through the bot).

## C. Refs
`V0001` locum vacancy · `P0001` permanent/part-time · `A0001` locum available · `E0001` event. Never reused.

## D. Card formats (HTML parse mode)
### D1 Locum vacancy
```
<b>🩺 DOCTOR LOCUM</b> · <code>V0123</code>
<b>🟢 OPEN</b>

🏥 Klinik Senyum
📍 Puchong, Petaling, Selangor          (area, district, state; duplicates dropped)
📅 Sat 12 Dec 2026 · 9:00 AM–6:00 PM
      Sun 13 Dec 2026 · Full day        (max 6 lines, then "+N more dates")
💰 RM40/hr or 40% (whichever is higher)
👤 Contact: Dr Lim
📋 <requirements>                        (optional)
📝 <notes>                               (optional)
⭐ 4.8 (12 reviews)                       (if any)

#locum #doctor #selangor #petaling #dec2026 #v0123
[✋ Apply → t.me/<bot>?start=apply_V0123] [🔎 More jobs → web]
```
MA: `💉 MEDICAL ASSISTANT LOCUM`. Clinic Assistant: `🧑‍⚕️ CLINIC ASSISTANT LOCUM`. Permanent: `💼 HIRING DOCTOR|MEDICAL ASSISTANT|CLINIC ASSISTANT`, date line `📅 Permanent / part-time`, tag `#hiring`.
### D2 Available
Header `🙋 AVAILABLE TO WORK · DOCTOR|MEDICAL ASSISTANT|CLINIC ASSISTANT`, first line `👤 <name>`, button `📩 Contact this locum` (clinics only).
### D3 Event
```
<b>📅 MEDICAL EVENT</b> · <code>E0001</code>

<b>Title</b>
🏢 Organiser
🗓 Sun 10 Jan 2027 · 9:00 AM            (MYT)
📍 Venue, State | 💻 Online
🎟 Free | RM450
🎓 6 CPD points
#event #selangor #e0001
```
### D4 Status (edited in place, never reposted)
🟢 OPEN · 🔴 FILLED · ⚫ EXPIRED · ⚪ CANCELLED. Non-open cards keep only the "See open jobs" button.
### D5 Rate
Number mandatory; amount never judged. Hint only: doctor RM35/hr or 35% whichever higher; Clinic Assistant RM12/hr or RM100/day.
Units: /hr /day /session /month or %. Stored as integer sen + `numeric(5,2)` percent.
### D6 Hashtags
kind (`#locum #hiring #available`) · role (`#doctor #ca`) · `#<state>` · `#<district>` · `#<specialty>` · `#<mon><yyyy>` (max 3) · `#<ref>`.

## E. Finding jobs (simplest first)
hashtags in the group → bot 🔎 Find Jobs (role → state → list + Apply) → web/Mini App filters (role, type, state, district, date, rate sort, text) → 🔔 alerts (role + state/district + optional min RM, ≤5 DMs/day).

## F. Rejection codes
| Code | Meaning | Who |
|---|---|---|
| R1 | not medical (GP, pharmacy, aesthetics, unrelated) | rules/model |
| R2 | spam, ads, links, investment | rules/model (+strike) |
| R3 | missing details (normally handled by fix buttons) | system |
| R4 | patient data / IC numbers (PDPA) | rules (+strike) |
| R5 | race/religion requirement (language, gender, marital preference OK → card note, D-30/D-31) | rules/model |
| R6 | student/GAP offered as practising doctor (Act 804) | model/DB |
| R7 | misleading / scam risk | model/admin |
| R8 | duplicate of an open listing | **system only** |
| R9 | abusive language | rules (+strike) |
| R10 | not a listing (chat/question) | rules/model |
3 strikes (R2/R4/R9) → banned from the group + join requests auto-declined.

## G. Compliance basis
PDPA 2010 s.6, s.7(3), s.40 · PDP Regulations 2013 reg.3 · Medical Act 1971 (Act 804) · Private Healthcare Facilities & Services Act 1998 (Act 586) · Employment Act 1955 s.69F (discrimination) · Competition Act 2010 s.4 · Defamation Act 1957.
