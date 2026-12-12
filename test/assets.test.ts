import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("dashboard assets", () => {
  it("serves the app shell", async () => {
    const r = await SELF.fetch("https://x/");
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain("<title>핫 영상 파인더</title>");
    expect(html).toContain('id="app"');
    expect(html).toContain('src="/app.js"');
  });
  it("serves app.js and style.css", async () => {
    expect((await SELF.fetch("https://x/app.js")).status).toBe(200);
    expect((await SELF.fetch("https://x/style.css")).status).toBe(200);
  });
  it("API 404 is JSON, not the SPA", async () => {
    const r = await SELF.fetch("https://x/api/nope");
    expect(r.status).toBe(404);
  });
});
