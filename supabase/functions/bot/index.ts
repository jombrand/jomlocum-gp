// Telegram webhook. Verifies X-Telegram-Bot-Api-Secret-Token (D-7), acks fast, processes in background.
import { runtime } from "../_shared/runtime.ts";
import { handleUpdate } from "./handler.ts";

Deno.serve(async (req) => {
  const ctx = runtime();
  if (req.method !== "POST") return new Response("ok");
  if (req.headers.get("x-telegram-bot-api-secret-token") !== ctx.env.TG_WEBHOOK_SECRET) return new Response("forbidden", { status: 403 });
  const update = await req.json();
  const work = handleUpdate(ctx, update);
  // EdgeRuntime.waitUntil keeps the isolate alive after we return 200 (Telegram retries on slow responses).
  // deno-lint-ignore no-explicit-any
  const er = (globalThis as any).EdgeRuntime;
  if (er?.waitUntil) er.waitUntil(work); else await work;
  return new Response("ok");
});
