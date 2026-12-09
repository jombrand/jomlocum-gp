// Local dev server: api + bot webhook + cron on :8787 against a local Postgres. Telegram calls are logged, not sent,
// unless DEV_REAL_TG=1. Usage: DB_URL=postgres://… deno run -A dev.ts
import postgres from "npm:postgres@3.4.5";
import { Tg } from "./_shared/tg.ts";
import { loadEnv } from "./_shared/env.ts";
import type { Ctx } from "./_shared/service.ts";
import { handleApi } from "./api/handler.ts";
import { handleUpdate } from "./bot/handler.ts";
import { handleCron } from "./cron/handler.ts";
import { signSession } from "./_shared/auth.ts";

const defaults: Record<string, string> = { TG_BOT_TOKEN: "dev:token", TG_WEBHOOK_SECRET: "dev", TG_GROUP_ID: "-1001", SESSION_SECRET: "dev-session", WEB_URL: "http://localhost:5173" };
const env = loadEnv((k) => Deno.env.get(k) ?? defaults[k]);
const logFetch = (async (url: string, init: RequestInit) => {
  console.log("[tg]", String(url).split("/").pop(), String(init.body).slice(0, 160));
  return new Response(JSON.stringify({ ok: true, result: { message_id: Math.floor(Math.random() * 1e6) } }));
}) as typeof fetch;
const ctx: Ctx = {
  env,
  sql: postgres(env.DB_URL, { prepare: false, types: { bigint: postgres.BigInt }, transform: { undefined: null }, onnotice: () => {} }) as never,
  tg: new Tg(env.TG_BOT_TOKEN, Deno.env.get("DEV_REAL_TG") ? fetch : logFetch),
};
const port = Number(Deno.env.get("PORT") ?? 8787);
Deno.serve({ port }, async (req) => {
  const p = new URL(req.url).pathname;
  if (p.startsWith("/api")) return handleApi(ctx, req);
  if (p === "/cron") return handleCron(ctx, req);
  if (p === "/bot") { await handleUpdate(ctx, await req.json()); return new Response("ok"); }
  if (p === "/dev/session") { // local only: mint a session for a Telegram user id
    const id = Number(new URL(req.url).searchParams.get("tg"));
    return new Response(await signSession(id, env.SESSION_SECRET));
  }
  return new Response("not found", { status: 404 });
});
