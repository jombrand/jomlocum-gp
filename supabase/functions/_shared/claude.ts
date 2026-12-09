// Claude classifier (D-10). Haiku 5.5 rejects non-default temperature → determinism via
// effort "low" + JSON-schema structured output (F11). Input = redacted listing text only.
import Anthropic from "npm:@anthropic-ai/sdk@^0.70";
import type { Classifier, ClassifierOut } from "./moderate.ts";

export const CLASSIFIER_MODEL = "claude-haiku-5-5";

export const SYSTEM_PROMPT = `You moderate posts for a Malaysian medical-only job group (locum and permanent jobs for doctors and clinic assistant).
Return JSON only, matching the schema.

Decide:
- approve: a genuine medical job vacancy, permanent/part-time hiring ad, or a doctor/Clinic Assistant announcing their own locum availability.
- reject with a code:
  R1 not medical (GP, medical, pharmacy, aesthetics, unrelated)
  R2 spam, promotion, investment, product or service advertising
  R4 contains patient data or identity-card numbers
  R5 discriminatory requirement by race or religion (language, gender and marital preferences, e.g. "female Clinic Assistant", "preferably single", are allowed: copy them into requirements)
- clinic for sale / takeover ads: decision review (admin approves), never reject
  R6 offers a medical student or Housemen graduate as a practising doctor
  R7 misleading, hoax or scam signs (upfront fees, fake clinic, too-vague with pressure tactics)
  R9 abusive or offensive language
  R10 not a listing (question, chat, greeting)
- review: anything you are not sure about.
Never judge the rate amount. Only check that a number is present; low or high amounts are the poster's choice.
Never use R3 or R8.

Extract fields from the text (null when absent; do not guess):
kind: locum_vacancy | permanent | available
role_needed: doctor | ca
clinic_name, contact_name (a person's name as written, e.g. "Dr Lim"), state (Malaysian state or federal territory), district, area (town/neighbourhood)
rate_amount_sen (integer, RM x 100), rate_unit (hour|day|session|month|percent), rate_percent (string, e.g. "35"), rate_note
slots: list of {date (YYYY-MM-DD), part (morning|afternoon|evening|full_day|custom), start (HH:MM 24h), end (HH:MM)}; resolve relative dates against TODAY.
specialty, requirements.
confidence: 0..1 for the decision.`;

const nullable = (t: string) => ({ type: [t, "null"] });
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["decision", "rejection_code", "confidence", "flags", "fields"],
  properties: {
    decision: { type: "string", enum: ["approve", "reject", "review"] },
    rejection_code: { type: ["string", "null"], enum: ["R1", "R2", "R4", "R5", "R6", "R7", "R9", "R10", null] },
    confidence: { type: "number" },
    flags: { type: "array", items: { type: "string" } },
    fields: {
      type: "object",
      additionalProperties: false,
      required: ["kind", "role_needed", "clinic_name", "contact_name", "state", "district", "area",
        "rate_amount_sen", "rate_unit", "rate_percent", "rate_note", "slots", "specialty", "requirements"],
      properties: {
        kind: { type: ["string", "null"], enum: ["locum_vacancy", "permanent", "available", null] },
        role_needed: { type: ["string", "null"], enum: ["doctor", "ca", "ma", null] },
        clinic_name: nullable("string"), contact_name: nullable("string"),
        state: nullable("string"), district: nullable("string"), area: nullable("string"),
        rate_amount_sen: nullable("integer"),
        rate_unit: { type: ["string", "null"], enum: ["hour", "day", "session", "month", "percent", null] },
        rate_percent: nullable("string"), rate_note: nullable("string"),
        slots: {
          type: "array",
          items: {
            type: "object", additionalProperties: false, required: ["date", "part", "start", "end"],
            properties: {
              date: { type: "string" },
              part: { type: "string", enum: ["morning", "afternoon", "evening", "full_day", "custom"] },
              start: nullable("string"), end: nullable("string"),
            },
          },
        },
        specialty: nullable("string"), requirements: nullable("string"),
      },
    },
  },
};

export function makeClaudeClassifier(apiKey: string, model = CLASSIFIER_MODEL): Classifier {
  const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 20_000 });
  return async (redacted: string, today: string): Promise<ClassifierOut> => {
    const res = await client.messages.create({
      model,
      max_tokens: 1500,
      system: SYSTEM_PROMPT,
      thinking: { type: "disabled" },
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      messages: [{ role: "user", content: `TODAY: ${today}\n\nPOST:\n${redacted.slice(0, 4000)}` }],
    } as never) as Anthropic.Message;
    if (res.stop_reason === "refusal") throw new Error("refusal");
    const text = res.content.find((b) => b.type === "text");
    if (!text || text.type !== "text") throw new Error("no text block");
    const parsed = JSON.parse(text.text) as ClassifierOut;
    const f = parsed.fields as Record<string, unknown>;
    for (const k of Object.keys(f)) if (f[k] === null) delete f[k];
    for (const s of (parsed.fields.slots ?? []) as unknown as Record<string, unknown>[]) {
      if (s.start === null) delete s.start;
      if (s.end === null) delete s.end;
    }
    return parsed;
  };
}
