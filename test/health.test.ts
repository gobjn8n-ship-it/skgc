import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("health", () => {
  it("GET /api/health returns ok", async () => {
    const res = await SELF.fetch("https://x/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
  it("seeds default groups", async () => {
    const r = await env.DB.prepare("SELECT name FROM groups ORDER BY sort_order").all<{ name: string }>();
    expect(r.results.map((x) => x.name)).toEqual(["여행", "쇼핑"]);
  });
});
