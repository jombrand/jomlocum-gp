import { assertEquals } from "jsr:@std/assert@1";
import { cors } from "../api/handler.ts";

Deno.test("CORS echoes the ORIGIN of WEB_URL, never its path (Pages outage 7 Dec)", () => {
  const W = "https://jombrand.github.io/jomlocum";
  assertEquals(cors("https://jombrand.github.io", W)["access-control-allow-origin"], "https://jombrand.github.io");
  assertEquals(cors("https://evil.example", W)["access-control-allow-origin"], "https://jombrand.github.io");
  assertEquals(cors("https://app.jomlocum.my", "https://app.jomlocum.my/")["access-control-allow-origin"], "https://app.jomlocum.my");
  assertEquals(cors(null, W)["access-control-allow-origin"], "https://jombrand.github.io");
});
