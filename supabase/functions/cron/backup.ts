// D-51 monthly backup: every public table → one gzipped JSON in private Storage bucket "backups". Keeps the newest 6.
// Restore: download from Dashboard → Storage → backups, gunzip, insert per table. Contains member PII: never make the bucket public.
import type { Ctx } from "../_shared/service.ts";

const KEEP = 6;

export async function runBackup(ctx: Ctx) {
  const base = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!base || !key) return { error: "storage env missing" };
  const tables = await ctx.sql`select tablename from pg_tables where schemaname = 'public' order by 1`;
  const dump: Record<string, unknown> = { taken_at: new Date().toISOString() };
  for (const { tablename } of tables) {
    const [{ rows }] = await ctx.sql`select coalesce(json_agg(t), '[]'::json) rows from ${ctx.sql(tablename)} t`;
    dump[tablename] = rows;
  }
  const raw = new TextEncoder().encode(JSON.stringify(dump));
  const gz = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
  const name = `jomlocum-${new Date().toISOString().slice(0, 10)}.json.gz`;
  const h = { authorization: `Bearer ${key}`, apikey: key };
  const up = await fetch(`${base}/storage/v1/object/backups/${name}`, { method: "POST", headers: { ...h, "content-type": "application/gzip", "x-upsert": "true" }, body: gz });
  if (!up.ok) return { error: `upload ${up.status}: ${await up.text()}` };
  // prune: keep newest KEEP
  const ls = await fetch(`${base}/storage/v1/object/list/backups`, { method: "POST", headers: { ...h, "content-type": "application/json" },
    body: JSON.stringify({ prefix: "", limit: 100, sortBy: { column: "name", order: "desc" } }) });
  const files: { name: string }[] = ls.ok ? await ls.json() : [];
  const old = files.map((f) => f.name).filter((n) => n.startsWith("jomlocum-")).slice(KEEP);
  if (old.length) await fetch(`${base}/storage/v1/object/backups`, { method: "DELETE", headers: { ...h, "content-type": "application/json" }, body: JSON.stringify({ prefixes: old }) });
  await ctx.sql`insert into audit_log (actor, action, entity, entity_id) values ('cron', 'backup', 'storage', ${name})`;
  return { backup: name, tables: tables.length, raw_kb: Math.round(raw.length / 1024), gz_kb: Math.round(gz.length / 1024), pruned: old.length };
}
