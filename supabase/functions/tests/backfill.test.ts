import { assert, assertEquals } from "jsr:@std/assert@1";
import { scan, report, redact } from "../../../tools/backfill_scan.ts";

const exp = { name: "Test group", messages: [
  { id: 1, type: "message", date: "2026-11-30T10:00:00", from: "Old", from_id: "user1", text: "Need locum doctor 1/12 Puchong RM40/hr Klinik Senyum Dr Lim" },
  { id: 2, type: "message", date: "2026-12-02T09:00:00", from: "Clinic", from_id: "user2", text: "Need locum doctor Sat 12/12 9am-6pm Puchong RM40/hr Klinik Senyum. Contact Dr Lim 012-3456789" },
  { id: 3, type: "message", date: "2026-12-02T10:00:00", from: "Ali", from_id: "user3", text: "Earn RM5000 passive income with crypto! join now" },
  { id: 4, type: "message", date: "2026-12-03T10:00:00", from: "Clinic B", from_id: "user4", text: ["Klinik Ceria Shah Alam hiring full-time Clinic Assistant, basic RM1800/month. Contact Cik Ani"] },
  { id: 5, type: "service", date: "2026-12-03T11:00:00", from: "X", from_id: "user5", action: "join_group_by_request" },
  { id: 6, type: "message", date: "2026-12-04T11:00:00", from: "PromoBot", from_id: "user6", text: "Best deals click here" },
]};

Deno.test("backfill scan: date filter, cards to topics, spam, service, bots; report redacted", async () => {
  const rows = await scan(exp, "2026-12-01");
  assertEquals(rows.length, 5, "msg before 1 Dec skipped");
  const v = Object.fromEntries(rows.map((r) => [r.id, r]));
  assertEquals(v[2].topic, "doctor");
  assertEquals(v[3].verdict, "spam");
  assertEquals(v[4].topic, "hiring");
  assertEquals(v[5].verdict, "service");
  assertEquals(v[6].verdict, "bot_or_channel");
  const md = report(rows, "2026-12-01", "Test group");
  assert(!md.includes("012-3456789") && !md.includes("Dr Lim") && !md.includes("Ani"), "report must be redacted");
  assertEquals(redact("call 0123456789 or Dr Lim Ah"), "call [PHONE] or Dr [NAME]");
});

Deno.test("D-32 planMoves: latest open version forwarded, older reposts + expired deleted, chat untouched", async () => {
  const { planMoves } = await import("../../../tools/backfill_moves.ts");
  const post = (id: number, date: string, text: string, from_id = "user1") => ({ id, type: "message", date, from: "A", from_id, text });
  const L = "LOCUM DOCTOR NEEDED\nKlinik Tulen, Kepong\n13 December 2026\n9am-5pm\nRM35/hour";
  const exp = { messages: [
    post(1, "2026-12-01T10:00:00", L), post(2, "2026-12-03T10:00:00", L),                         // repost of an open listing
    post(3, "2026-11-02T10:00:00", "LOCUM Clinic Assistant NEEDED\nKlinik Yap, Klang\n7th November 2026\n9am to 5pm\nRM120"), // expired
    post(4, "2026-12-02T10:00:00", "WE ARE HIRING Clinic Assistant\nKlinik Suriani, Ampang\nGaji RM2,000"),
    post(5, "2026-12-02T11:00:00", "thank you doctor!", "user9"),
  ] };
  const m = await planMoves(exp, "2026-12-07");
  const by = Object.fromEntries(m.map((x) => [x.id, x.action + (x.topic ? ":" + x.topic : "")]));
  assertEquals(by, { 1: "delete", 2: "forward:doctor", 3: "delete", 4: "forward:hiring" });
});
