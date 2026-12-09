// Direct Postgres (service connection; bypasses RLS). Supabase: SUPABASE_DB_URL → transaction pooler,
// so prepared statements are off. All public reads must project public_listings/public_events fields.
import postgres from "npm:postgres@3.4.5";

export type Sql = ReturnType<typeof postgres>;
let cached: Sql | null = null;

export function db(url: string): Sql {
  if (!cached) {
    cached = postgres(url, {
      prepare: false, max: 3, idle_timeout: 20, connect_timeout: 10,
      types: { bigint: postgres.BigInt },
      transform: { undefined: null },
    });
  }
  return cached;
}

/** Turn a Postgres raise (P0001) into a plain-English message; hide everything else. */
export function friendly(e: unknown): string {
  const err = e as { code?: string; message?: string; constraint_name?: string };
  if (err?.code === "P0001" && err.message) return err.message;
  if (err?.code === "23505") return "This already exists.";
  if (err?.constraint_name === "rate_present") return "Please add the rate as a number.";
  if (err?.constraint_name === "place_present") return "Please add the state.";
  console.error("db error", err?.code, err?.message);
  return "Something went wrong. Please try again.";
}

/** bigint-safe JSON for responses (sen values arrive as BigInt). */
export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data, (_k, v) => typeof v === "bigint" ? Number(v) : v), {
    status, headers: { "content-type": "application/json", ...headers },
  });
