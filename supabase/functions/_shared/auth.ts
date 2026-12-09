// Identity = Telegram user, on both surfaces (one account across bot, Mini App and browser).
// - Mini App: initData HMAC-SHA256 (key = HMAC("WebAppData", bot_token)); reject auth_date > 24 h (D-7)
// - Browser: Telegram Login Widget (key = SHA256(bot_token)); same 24 h window
// - Then: stateless session token  base64url(uid.exp).hmac  signed with SESSION_SECRET (7 days)
const enc = new TextEncoder();
const MAX_AGE_S = 24 * 3600;

async function hmacKey(raw: BufferSource) {
  return await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}
async function hmac(key: BufferSource, data: string) {
  return new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(key), enc.encode(data)));
}
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
function safeEq(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export interface TgUser { id: number; first_name?: string; last_name?: string; username?: string; photo_url?: string }

export async function verifyInitData(initData: string, botToken: string, nowS = Math.floor(Date.now() / 1000)): Promise<TgUser | null> {
  const p = new URLSearchParams(initData);
  const hash = p.get("hash");
  if (!hash) return null;
  p.delete("hash");
  const dcs = [...p.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = await hmac(enc.encode("WebAppData"), botToken);
  if (!safeEq(hex(await hmac(secret, dcs)), hash)) return null;
  const authDate = Number(p.get("auth_date"));
  if (!authDate || nowS - authDate > MAX_AGE_S) return null;
  try { return JSON.parse(p.get("user") ?? "null"); } catch { return null; }
}

export async function verifyLoginWidget(data: Record<string, string | number>, botToken: string, nowS = Math.floor(Date.now() / 1000)): Promise<TgUser | null> {
  const { hash, ...rest } = data;
  if (!hash) return null;
  const dcs = Object.keys(rest).sort().map((k) => `${k}=${rest[k]}`).join("\n");
  const secret = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(botToken)));
  if (!safeEq(hex(await hmac(secret, dcs)), String(hash))) return null;
  if (nowS - Number(rest.auth_date) > MAX_AGE_S) return null;
  return { id: Number(rest.id), first_name: rest.first_name as string, last_name: rest.last_name as string, username: rest.username as string };
}

const b64u = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => atob(s.replace(/-/g, "+").replace(/_/g, "/"));

export async function signSession(tgUserId: number, secret: string, ttlS = 7 * 86400, nowS = Math.floor(Date.now() / 1000)) {
  const body = b64u(`${tgUserId}.${nowS + ttlS}`);
  return `${body}.${hex(await hmac(enc.encode(secret), body))}`;
}
export async function verifySession(token: string, secret: string, nowS = Math.floor(Date.now() / 1000)): Promise<number | null> {
  const [body, sig] = token.split(".");
  if (!body || !sig || !safeEq(hex(await hmac(enc.encode(secret), body)), sig)) return null;
  const [uid, exp] = unb64u(body).split(".").map(Number);
  return exp > nowS ? uid : null;
}

/** Test helper: build a valid initData string (used by tests + local dev seeding only). */
export async function buildInitData(user: TgUser, botToken: string, authDate = Math.floor(Date.now() / 1000)) {
  const p = new URLSearchParams({ auth_date: String(authDate), query_id: "test", user: JSON.stringify(user) });
  const dcs = [...p.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("\n");
  p.set("hash", hex(await hmac(await hmac(enc.encode("WebAppData"), botToken), dcs)));
  return p.toString();
}
