// Builds the request context once per isolate (Edge Function cold start).
import { loadEnv, type Env } from "./env.ts";
import { db } from "./db.ts";
import { Tg } from "./tg.ts";
import { makeClaudeClassifier } from "./claude.ts";
import type { Ctx } from "./service.ts";

let ctx: Ctx | null = null;
export function runtime(env: Env = loadEnv()): Ctx {
  if (!ctx) {
    ctx = {
      env,
      sql: db(env.DB_URL),
      tg: new Tg(env.TG_BOT_TOKEN),
      classifier: env.ANTHROPIC_API_KEY ? makeClaudeClassifier(env.ANTHROPIC_API_KEY) : undefined,
    };
  }
  return ctx;
}
