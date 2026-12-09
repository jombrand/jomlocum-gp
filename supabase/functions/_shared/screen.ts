// Join-request screening (group set to "Approve new members"). Bot is admin with can_invite_users.
// Flow: chat_join_request → hard checks → DM challenge (role + tap-the-tooth captcha) → approve/decline.
const SPAM_NAME = /(crypto|forex|btc|usdt|invest|profit|earn|loan|casino|bet|slot|promo|airdrop|bot\b|vip|signal|trader|binary|sugar|escort|xxx|onlyfans|followers|📈|💰|🎰|🔞)/i;
const LINK = /(https?:\/\/|t\.me\/|@\w{5,}|www\.)/i;

export interface JoinCandidate {
  user: { id: number; is_bot?: boolean; first_name?: string; last_name?: string; username?: string };
  bio?: string;
  banned?: boolean;
}
export interface Screen { verdict: "decline" | "challenge"; score: number; reasons: string[] }

export function screenJoin(c: JoinCandidate): Screen {
  const reasons: string[] = [];
  let score = 0;
  const name = `${c.user.first_name ?? ""} ${c.user.last_name ?? ""}`.trim();
  if (c.user.is_bot) return { verdict: "decline", score: 100, reasons: ["is_bot"] };
  if (c.banned) return { verdict: "decline", score: 100, reasons: ["banned"] };
  if (SPAM_NAME.test(name) || SPAM_NAME.test(c.user.username ?? "")) { score += 60; reasons.push("spam_name"); }
  if (c.bio && (SPAM_NAME.test(c.bio) || LINK.test(c.bio))) { score += 60; reasons.push("spam_bio"); }
  if (LINK.test(name)) { score += 60; reasons.push("link_in_name"); }
  if (!/[a-z]/i.test(name)) { score += 10; reasons.push("no_latin_name"); }   // Chinese/Tamil/Jawi names are normal here: only + no username (15) → role pick
  if (!c.user.username) { score += 5; reasons.push("no_username"); }
  return { verdict: score >= 60 ? "decline" : "challenge", score, reasons };
}

export const JOIN_ROLES = [
  { key: "doctor", label: "🩺 Doctor" },
  { key: "ma", label: "💉 Medical assistant (PPP)" },
  { key: "ca", label: "🧑‍⚕️ Clinic assistant" },
  { key: "clinic", label: "🏥 Clinic owner / manager" },
  { key: "student", label: "🎓 Medical student / houseman" },
  { key: "supplier", label: "📦 Supplier / event organiser" },
  { key: "other", label: "🚫 None of these" },
] as const;

const EMOJI = ["🩺", "💊", "🍎", "🚗", "🐟", "⚽", "🎸", "🌵"];
/** Captcha: "Tap the 🩺". Deterministic from a seed so the answer needn't be stored in plain. */
export function captcha(seed: number): { options: string[]; answerIndex: number } {
  const pool = EMOJI.slice(1);
  const pick: string[] = [];
  let s = seed >>> 0;
  while (pick.length < 3) {
    s = (s * 1103515245 + 12345) >>> 0;
    const e = pool[s % pool.length];
    if (!pick.includes(e)) pick.push(e);
  }
  const answerIndex = (s >>> 8) % 4;
  pick.splice(answerIndex, 0, "🩺");
  return { options: pick, answerIndex };
}
