// API client. Session token minted by the api function from verified Telegram data; stored in localStorage.
export const API = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ?? "/api";
export const BOT = (import.meta.env.VITE_BOT_USERNAME as string | undefined) ?? "GPLocumJomBot";
export const GROUP = (import.meta.env.VITE_GROUP_USERNAME as string | undefined) ?? "malaysiaGP";

const KEY = "jl_token";
export const token = { get: () => localStorage.getItem(KEY), set: (t: string) => localStorage.setItem(KEY, t), clear: () => localStorage.removeItem(KEY) };

export class ApiError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const t = token.get();
  const res = await fetch(API + path, {
    method: opts.method ?? "GET",
    headers: { "content-type": "application/json", ...(t ? { authorization: `Bearer ${t}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) token.clear();
    throw new ApiError(res.status, data.error ?? "Something went wrong.");
  }
  return data as T;
}

export interface Slot { date: string; part: string; start?: string | null; end?: string | null }
export interface Listing {
  ref: string; kind: "locum_vacancy" | "permanent" | "available"; role_needed: "doctor" | "ca" | "ma"; status: string;
  specialty?: string | null; clinic_name?: string | null; clinic_verified?: boolean; poster_verified?: boolean; contact_name?: string | null;
  state?: string | null; district?: string | null; area?: string | null; rate_amount_sen?: number | null; rate_unit?: string | null;
  rate_percent?: string | null; rate_note?: string | null; requirements?: string | null; notes?: string | null; slots: Slot[];
  slot_date?: string | null; slot_count?: number;   // D-49: web list = one row per date
  posted_at?: string; expires_at?: string; rating_avg?: string | null; rating_count?: number; group_url?: string | null;
}
export interface Region { id: number; level: 1 | 2; parent_id: number | null; name: string }
export interface Me {
  tg_user_id: number; tg_username?: string; display_name?: string; full_name?: string; phone?: string; email?: string;
  role?: "doctor" | "ca" | "ma" | "clinic" | "supplier"; segment?: string; specialty?: string; years_experience?: number; bio?: string;
  home_region_id?: number; apc_expiry?: string; verification_status: string; apc_no?: string | null; ca_cert_no?: string | null; rating_avg?: string; rating_count: number;
  onboarded: boolean; is_admin: boolean; consent: Record<string, boolean>; org: any;
  roles: { role: Role; years: number }[]; workplace?: string | null; mdc_no?: string | null; details_complete: boolean;
}
export type Role = "doctor" | "ca" | "ma" | "clinic" | "supplier";
