// All config from env (Supabase function secrets). No secret ever reaches the web bundle.
export interface Env {
  TG_BOT_TOKEN: string;
  TG_BOT_USERNAME: string;      // without @
  TG_WEBHOOK_SECRET: string;    // X-Telegram-Bot-Api-Secret-Token
  TG_GROUP_ID: number;          // supergroup chat id (-100…)
  TG_GROUP_USERNAME: string;    // public group username, e.g. MYGROUP_PLACEHOLDER
  TG_ADMIN_IDS: number[];       // Telegram user ids allowed to /queue /approve /reject
  SESSION_SECRET: string;
  CRON_SECRET: string;
  ANTHROPIC_API_KEY?: string;
  INTAKE_DRY_RUN: boolean;
  JOIN_DRY_RUN: boolean;        // join screening: log only (default: same as INTAKE_DRY_RUN; set JOIN_DRY_RUN=false to go live first)      // true: classify + log only; never delete/post in the group
  WEB_URL: string;              // https://app.jomlocum.<domain>
  PRIVACY_URL: string;
  DB_URL: string;               // SUPABASE_DB_URL (pooler, transaction mode)
}

export function loadEnv(get: (k: string) => string | undefined = (k) => Deno.env.get(k)): Env {
  const req = (k: string) => {
    const v = get(k);
    if (!v) throw new Error(`missing env ${k}`);
    return v;
  };
  return {
    TG_BOT_TOKEN: req("TG_BOT_TOKEN"),
    TG_BOT_USERNAME: get("TG_BOT_USERNAME") ?? "JomLocumBot",
    TG_WEBHOOK_SECRET: req("TG_WEBHOOK_SECRET"),
    TG_GROUP_ID: Number(req("TG_GROUP_ID")),
    TG_GROUP_USERNAME: get("TG_GROUP_USERNAME") ?? "MYGROUP_PLACEHOLDER",
    TG_ADMIN_IDS: (get("TG_ADMIN_IDS") ?? "").split(",").filter(Boolean).map(Number),
    SESSION_SECRET: req("SESSION_SECRET"),
    CRON_SECRET: get("CRON_SECRET") ?? req("TG_WEBHOOK_SECRET"),
    ANTHROPIC_API_KEY: get("ANTHROPIC_API_KEY"),
    INTAKE_DRY_RUN: (get("INTAKE_DRY_RUN") ?? "true") !== "false",
    JOIN_DRY_RUN: (get("JOIN_DRY_RUN") ?? get("INTAKE_DRY_RUN") ?? "true") !== "false",
    WEB_URL: (get("WEB_URL") ?? "https://app.example.com").replace(/\/$/, ""),
    PRIVACY_URL: get("PRIVACY_URL") ?? "https://app.example.com/#/privacy",
    DB_URL: get("SUPABASE_DB_URL") ?? req("DB_URL"),
  };
}
