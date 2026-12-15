// Member-facing copy: professional simple English (D-1). Privacy notice: EN + BM (PDPA 2010 s.7(3)).
export const NOTICE_VERSION = "2026-12-v4";

/** Sister group (owner 10 Dec: always cross-market the other LocumJom group). */
/** D-G3: group title = product name. Set by setup (group phase) when it differs. */
export const GROUP_TITLE = "GP LocumJom";
export const SISTER = { name: "Dental LocumJom", group: "malaysiadental" } as const;
export const SISTER_LINE = `🦷 Dental jobs? Join <b>${SISTER.name}</b>: @${SISTER.group}`;

export const R_REPLY: Record<string, string> = {
  R1: "This group is for GP / medical clinic jobs only (doctors, medical assistants and clinic assistants). Dental jobs go to Dental LocumJom: @malaysiadental",
  R2: "Advertising, promotions and links are not allowed here. Supplier promos go in 🛍 Suppliers New Catalog &amp; Promos; events in 📅 Medical Events.",
  R3: "Your post is missing some details. Please add the role, date, location and rate.",
  R4: "Please do not share patient details or identity card numbers. Your post was removed to protect privacy.",
  R5: "Job requirements cannot be based on race or religion. Language, gender and marital preferences are fine and are shown on the card.",
  R6: "Medical students and housemen cannot be offered as locum doctors (Medical Act 1971: full registration + APC needed).",
  R7: "Your post looks unclear or risky. An admin will contact you if needed.",
  R8: "This looks like a repeat of a listing that is still open. Please edit your existing listing instead.",
  R9: "Please keep posts respectful.",
  R10: "This topic is for job listings only. For questions, message the bot or the admin.",
};

export const FIELD_PROMPT: Record<string, string> = {
  role: "Who do you need?",
  kind: "What type of post is this?",
  state: "Which state is the clinic in?",
  rate: "Please type the rate as a number. Examples: RM50/hr · RM400/session · RM800/day · RM50/hr or 40% whichever higher",
  date: "Which date(s)? Example: 12 Dec, 13 Dec 9am-6pm",
  clinic: "What is the clinic name? Type any name, e.g. Klinik Ceria.",
};

export const RATE_HINT = "Example rates: doctor RM40–80/hr or per session, MA RM20–35/hr, clinic assistant RM10–15/hr. The amount is your choice.";

export const WELCOME = `Welcome to <b>GP LocumJom</b> (@malaysiaGP) – free locum and jobs service for Malaysian GP and medical clinics.

Free for doctors, medical assistants, clinic assistants and clinics.
• Find locum jobs near you
• Get alerts for jobs that match you
• Post a job in one message

${SISTER_LINE}`;

export const PRIVACY_SHORT = `<b>Privacy notice / Notis privasi</b>
We collect your Telegram ID, the profile details you give us and your posts to run this job service. Your phone number is shared only with a clinic or locum you accept. A CV you upload is shared only with posters you apply to. You can export or delete your data any time with /privacy.
Kami mengumpul ID Telegram, butiran profil yang anda berikan dan siaran anda untuk menjalankan perkhidmatan pekerjaan ini. Nombor telefon anda hanya dikongsi dengan klinik atau locum yang anda terima. Anda boleh eksport atau padam data anda pada bila-bila masa melalui /privacy.
Full notice / Notis penuh: {privacy_url}`;

export const CONSENT_Q: Record<string, string> = {
  platform_use: "Do you agree to the privacy notice so we can run your account? (required)",
  marketing: "May we send you occasional news about medical events, CME courses and offers? (optional)",
  third_party_sharing: "May we share your name, role and area with medical suppliers and event organisers? Your phone number is never shared. (optional)",
};

export const SEGMENTS = [
  { key: "gp", role: "doctor", label: "🩺 Doctor (GP / MO)" },
  { key: "specialist", role: "doctor", label: "🎓 Specialist / Family Medicine" },
  { key: "locum_ma", role: "ma", label: "💉 Medical Assistant (PPP)" },
  { key: "locum_ca", role: "ca", label: "🧑‍⚕️ Clinic assistant" },
  { key: "clinic_provider", role: "clinic", label: "🏥 Clinic owner" },
  { key: "clinic_manager", role: "clinic", label: "🗂 Clinic manager" },
  { key: "medical_student", role: "doctor", label: "📚 Medical student" },
  { key: "houseman", role: "doctor", label: "📘 Houseman / awaiting housemanship" },
  { key: "supplier", role: "supplier", label: "📦 Supplier / solution provider" },
  { key: "event_organiser", role: "supplier", label: "🎤 Event organiser" },
] as const;

export const PINNED_RULES = `<b>📌 How GP LocumJom works</b>

<b>Clinics / employers</b>
• Locum openings → <b>✍️ Post Locum Job Listings</b>
• Permanent / part-time jobs → <b>💼 Post Hiring Ads</b>
🩺 / 💉 / 📋 are view-only: the bot posts the formatted listings there.
Posted in the wrong topic? The bot moves it to the right one.
Copy the pinned template in each topic, fill it in, send. The bot turns it into a standard card within seconds and asks you if anything is missing.

<b>Doctors, MAs &amp; Clinic Assistants</b>
• Find locum jobs → 🩺 Find Doctor Locum Jobs · 💉 Find MA &amp; Clinic Assistant Jobs
• Permanent / part-time jobs → 📋 View Hiring Listings
• Free for a locum? → <b>🙋 Available to Work (Promote Yourself)</b>
Tap ✋ Apply on any card. The clinic gets your profile and shares contact details when they accept. Turn on 🔔 Job Alerts in the bot to get matching jobs by DM.

<b>Suppliers &amp; partners</b>
New catalogues and promos → <b>🛍 Suppliers New Catalog &amp; Promos</b> (admin approves before it appears).
Courses, CPD and events → <b>📅 Medical Events</b> (admin approves before it appears).

<b>Rules</b>
1. GP / medical clinics only. No pharmacy-retail or beauty posts. Dental jobs → <b>Dental LocumJom</b> (@malaysiadental).
2. No spam, links or promotions outside 🛍 Suppliers. No investment or crypto posts. Spam = instant ban.
3. No patient details or IC numbers.
4. No requirements based on race or religion. Language, gender and marital preferences are fine.
5. Rate or salary must include a number. The amount is your choice.
6. Be respectful. Repeated breaks = removal (admins review after 3 strikes).
7. No-shows, unpaid work or false ads: report with /report. Admins review; confirmed breaches may be published as a community notice in 💬 Feedback &amp; Support.

<b>Check before you engage</b>
LocumJom is a notice board. We do not verify listings, profiles or registration numbers (MMC, APC, SSM, KKM). Job posters: check the applicant's MMC / APC yourself before engaging. Applicants: check the job and the clinic. LocumJom is not liable for wrong or false information posted by members.

<b>Questions, problems or ideas?</b> Use <b>💬 Feedback &amp; Support</b>: your message goes privately to the admins. Please don't DM admins directly.

Free for everyone. Web app: {web_url}`;

/** Copy-paste templates pinned in each posting topic (D-29). <pre> = tap-to-copy in Telegram. Parsed by extract.ts. */
export const TEMPLATES = {
  intake: { title: "✍️ <b>GP LocumJom · Post a locum opening</b> — tap 📋 Copy template below, paste, fill in, send here.", body:
`LOCUM NEEDED
Role: Doctor / Medical Assistant / Clinic Assistant (keep one)
Clinic: 
Area: (town, state)
Date: (e.g. 19/12/2026, 20/12/2026)
Time: (e.g. 9am-5pm, or 6pm-12am)
Rate: RM__/hr or RM___/session
Contact person: 
Requirements: (optional)` },
  hiring_post: { title: "💼 <b>GP LocumJom · Post a job opening</b> — tap 📋 Copy template below, paste, fill in, send here.", body:
`HIRING
Role: Doctor / Medical Assistant / Clinic Assistant (keep one)
Type: Full-time / Part-time (keep one)
Clinic: 
Area: (town, state)
Salary: RM____/month
Contact person: 
Requirements: (optional)` },
  locums: { title: "🙋 <b>GP LocumJom · Tell clinics you're free</b> — tap 📋 Copy template below, paste, fill in, send here.", body:
`AVAILABLE FOR LOCUM
Role: Doctor / Medical Assistant / Clinic Assistant (keep one)
Name: Dr / Cik ____
Area: (towns, state)
Date: (e.g. 19/12/2026, 20/12/2026)
Time: (e.g. full day)
Rate: RM__/hr
APC valid until: (doctors)` },
  promos: { title: "🛍 <b>GP LocumJom · Share a catalogue or promo</b> — tap 📋 Copy template below, paste, fill in, send here (photo + caption OK). An admin approves it before it appears.", body:
`PROMO
Company: 
Offer / product: 
Price or discount: 
Valid until: 
How to order: (link, WhatsApp or contact)` },
  events: { title: "📅 <b>GP LocumJom · Share a medical event</b> — tap 📋 Copy template below, paste, fill in, send here (poster photo + caption OK). An admin approves it before it appears.", body:
`EVENT
Title: 
Organiser: 
Date: DD/MM/YYYY (e.g. 19/12/2026)
Time: HH:MM - HH:MM (e.g. 09:00 - 17:00)
Venue: (or Online)
Fee: RM___ / Free
CPD points: (if any)
How to register: (link or contact)` },
} as const;

/** Pinned in General (D-31): the group's signpost. Telegram cannot hide closed topics, so General points members to the right one. */
export function directory(link: (key: string) => string, bot: string): string {
  const a = (k: string, label: string) => `<a href="${link(k)}">${label}</a>`;
  return `<b>🧭 GP LocumJom · Where to go</b>

<b>Looking for work</b>
${a("doctor", "🩺 Find Doctor Locum Jobs")}
${a("ca", "💉 Find MA & Clinic Assistant Jobs")}
${a("hiring", "📋 View Hiring Listings")}: permanent and part-time jobs
${a("locums", "🙋 Available to Work")}: post your availability

<b>Hiring</b>
${a("intake", "✍️ Post Locum Job Listings")}: locum shifts
${a("hiring_post", "💼 Post Hiring Ads")}: permanent and part-time staff

<b>Suppliers & events</b>
${a("promos", "🛍 Suppliers New Catalog & Promos")}: admin approval
${a("events", "📅 Medical Events")}: admin approval

${a("rules", "📌 Rules & How to Post")}
${a("feedback", "💬 Feedback & Support")}: private messages to the admins (please don't DM admins), and how to support this free service
🔔 Job alerts by DM: <a href="https://t.me/${bot}?start=onb">start @${bot}</a>

<b>Sister group</b>
🦷 <a href="https://t.me/${SISTER.group}">${SISTER.name}</a>: dental locums and jobs`;
}

/** D-38: pinned in the view-only topics (🩺 / 💉 / 📋). Members read + Apply; posting happens in ✍️ / 💼. */
export function viewOnlyNotice(postLink: string, postLabel: string, bot: string): string {
  return `👀 <b>View only.</b> Every listing here is posted by @${bot} in one standard format. Listings come from members: check the job and the clinic before you start.

✋ <b>To apply:</b> tap ✋ Apply under a card.
✍️ <b>To post a job:</b> use <a href="${postLink}">${postLabel}</a>. The bot formats it and posts it here.
🔔 <b>Job alerts by DM:</b> <a href="https://t.me/${bot}?start=ob_view">start @${bot}</a>`;
}

export function movedNotice(to: string, label: string): string {
  return `🔒 <b>This topic is closed.</b>\n\nPlease use <a href="${to}">${label}</a>.`;
}

// D-36 CV / resume (optional)
export const CV_PROMPT = `📄 <b>(Optional) Upload your CV/Resume for better locum request approval chance.</b>
Send it here as a file: PDF, Word or image, max 10 MB. It is shared only with posters you apply to, and reused for your next applications.`;
export const CV_SAVED = "📄 CV saved. Posters you apply to can view it. Send a new file any time to replace it, or use /cv to remove it.";
export const CV_BAD = "Please send a PDF, Word (.doc/.docx), JPG or PNG file under 10 MB.";
export const CV_PHOTO = "Please send your CV as a file (📎 → File) so it stays readable, not as a photo.";

// D-37 onboarding campaign (HELD: sent only via cron ?job=announce_onboard&confirm=yes after owner OK)
export const ONBOARD_ANNOUNCE = `📣 <b>Welcome to GP LocumJom</b>

Every job post here becomes a standard card you can filter and apply to in one tap. Phone numbers are never shown publicly.

<b>Do this once (1 minute)</b>
1️⃣ Tap <b>▶️ Start LocumJom</b> below
2️⃣ Choose your role and state
3️⃣ (Optional) Add your phone number, shared only with a clinic or locum you accept
4️⃣ (Optional) Upload your CV/Resume for a better locum request approval chance

<b>Then</b>
🩺 Doctors · 💉 MAs · 🧑‍⚕️ Clinic Assistants: job alerts by DM, apply with ✋ Apply
🏥 Clinics: post in ✍️ or 💼, receive applicants privately
🙋 Free to locum? Post your dates in 🙋 Available to Work

${SISTER_LINE}

━━━━━━━━━━
📣 <b>Selamat datang ke GP LocumJom</b>
Setiap iklan kerja dipaparkan sebagai kad standard yang mudah ditapis dan dimohon dengan satu tekan. Nombor telefon tidak pernah dipaparkan secara umum.
<b>Buat sekali (1 minit):</b> tekan <b>▶️ Start LocumJom</b>, pilih peranan dan negeri, (pilihan) kongsi nombor telefon, hanya untuk klinik/locum yang anda terima, dan (pilihan) muat naik CV anda.`;

// Owner 8 Dec: 💬 Feedback & Support (closed topic; messages go privately to admins through the bot)
export const FEEDBACK_PIN = `💬 <b>Feedback &amp; Support</b>

Found an error, have a suggestion, or need help? Tap the button below and write to us. Your message goes <b>privately</b> to the admins through @{bot}: only you and the admins can see it, and we reply there.

Please don't DM admins directly. Using this button means every message is tracked and answered.

🚩 <b>Report a member</b>
Applied for or posted a job and something went wrong? Job posters can report applicants (no-show, false APC or experience, abuse). Applicants can report job posters (false advertising, unpaid or late payment, abuse). Tap <b>🚩 Report a member</b>, or use <b>My jobs</b> on the web app. Admins review every report privately, and the other person gets a chance to reply. Confirmed breaches may lead to a ban or restriction and a community notice in this topic.

<i>Mesej anda dihantar secara peribadi kepada admin melalui bot. Hanya anda dan admin boleh melihatnya. Untuk melaporkan ahli (tidak hadir, iklan palsu, tidak bayar), tekan 🚩 Report a member.</i>`;

export const FEEDBACK_ASK = `💬 <b>Write your feedback</b>
Type your message: an error, a suggestion or a question. A screenshot is welcome (send it as a photo with a caption).

It goes privately to the LocumJom admins only, together with your Telegram name, so we can reply to you here. No patient details, please.`;

/** Caption for the pinned DuitNow QR photo (Telegram caption limit: 1024 chars). */
export const SUPPORT_CAPTION = `☕ <b>Keep GP LocumJom free for Malaysian GP clinics</b>

This channel, the bot and the web app are run by one person. Hosting and upkeep cost up to <b>RM500 a month</b>. If LocumJom helped you find a locum or fill a slot, you can chip in any amount by DuitNow: scan the QR and pay to <b>SIMPLE COMPLEX VENTURE</b>.

Every ringgit keeps this free for the whole medical community. Thank you! 🙏

<i>Sokong LocumJom: imbas QR DuitNow, sebarang jumlah. Terima kasih!</i>
<i>Voluntary contribution to the operator, not a tax-deductible donation.</i>`;

/** Owner 8 Dec: short, direct reminder (pinned WITH notification = reaches every member; Telegram has no @all). */
export const ONBOARD_SHORT = `📢 <b>GP LocumJom: 1-minute setup for all members</b>

Tap <b>▶️ Start LocumJom</b> below → Agree → pick your role → pick your state. Done.

🩺 Doctors, MAs &amp; Clinic Assistants: matching locum jobs by DM, apply in one tap
🏥 Clinics: applicants sent to you privately, no phone number shown
${SISTER_LINE}

━━━━━━━━━━
📢 <b>GP LocumJom: daftar 1 minit untuk semua ahli</b>
Tekan <b>▶️ Start LocumJom</b> → Setuju → pilih peranan → pilih negeri. Siap.`;

/** Owner 11 Dec: invite to JOIN the group. Bot DMs it to admins (cron ?job=invite) → admins forward to other chats; URL buttons survive forwarding.
 *  INVITE_WA = same text with plain links for WhatsApp (no buttons there). */
export const INVITE = `🩺 <b>Join GP LocumJom: free locum and jobs group for Malaysian GP clinics</b>

For doctors (GP / MO), medical assistants, clinic assistants and clinic owners.
• Locum shifts and permanent jobs, posted daily
• Every post in one clear format: area, date, time, rate
• Apply in one tap; your phone stays private until the clinic accepts
• Job alerts by DM for your role and state
• Clinics: post a job in one message, free

Tap <b>👉 Join GP LocumJom</b> below.

━━━━━━━━━━
🩺 <b>Sertai GP LocumJom: kumpulan locum dan kerja percuma untuk klinik GP Malaysia</b>

Untuk doktor (GP / MO), pembantu perubatan, pembantu klinik dan pemilik klinik.
• Syif locum dan kerja tetap, setiap hari
• Setiap iklan dalam format jelas: kawasan, tarikh, masa, kadar
• Mohon dengan satu tekan; nombor telefon kekal peribadi sehingga klinik menerima
• Amaran kerja melalui DM ikut peranan dan negeri
• Klinik: iklan kerja dalam satu mesej, percuma

Tekan <b>👉 Join GP LocumJom</b> di bawah.

${SISTER_LINE}`;

export const inviteWa = (group: string, bot: string) => `🩺 *Join GP LocumJom* – free locum & jobs group for Malaysian GP clinics
For doctors (GP / MO), medical assistants, clinic assistants and clinic owners.
• Locum shifts & permanent jobs, posted daily
• Clear format: area, date, time, rate
• Apply in one tap; phone stays private until the clinic accepts
• Job alerts by DM for your role and state
👉 Join: https://t.me/${group}
🔔 Job alerts: https://t.me/${bot}?start=ob_invite

🩺 *Sertai GP LocumJom* – kumpulan locum & kerja percuma untuk klinik GP Malaysia
• Syif locum & kerja tetap setiap hari
• Mohon satu tekan; telefon kekal peribadi
• Amaran kerja melalui DM
👉 Sertai: https://t.me/${group}

🦷 Dental jobs? Dental LocumJom: https://t.me/${SISTER.group}`;
