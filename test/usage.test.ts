import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { getSettings, getState, putSettings, setState } from "../src/lib/settings";
import { addUsage, canSpendUnits, canWriteSnapshots, getUsage, trackMeta } from "../src/lib/usage";

const day = "2026-12-12";

describe("settings", () => {
  it("defaults", async () => {
    const s = await getSettings(env.DB);
    expect(s.yt_daily_unit_limit).toBe(9000);
    expect(s.region).toBe("KR");
  });
  it("put overrides and keeps numbers numeric", async () => {
    await putSettings(env.DB, { short_max_sec: 60 });
    expect((await getSettings(env.DB)).short_max_sec).toBe(60);
  });
  it("rejects unknown key", async () => {
    await expect(putSettings(env.DB, { nope: 1 } as any)).rejects.toThrow("unknown setting: nope");
  });
  it("state round trip", async () => {
    expect(await getState(env.DB, "last:x")).toBeNull();
    await setState(env.DB, "last:x", "2026");
    expect(await getState(env.DB, "last:x")).toBe("2026");
  });
});

describe("usage", () => {
  it("unit limit", async () => {
    await addUsage(env.DB, day, { ytUnits: 8950 });
    expect(await canSpendUnits(env.DB, day, 50, 9000)).toBe(true);
    expect(await canSpendUnits(env.DB, day, 51, 9000)).toBe(false);
  });
  it("write limit", async () => {
    expect(await canWriteSnapshots(env.DB, "2026-12-13", 80000)).toBe(true);
    await addUsage(env.DB, "2026-12-13", { rowsWritten: 80001 });
    expect(await canWriteSnapshots(env.DB, "2026-12-13", 80000)).toBe(false);
  });
  it("trackMeta sums rows", async () => {
    await trackMeta(env.DB, "2026-12-14", [
      { meta: { rows_written: 3, rows_read: 5 } } as any,
      { meta: { rows_written: 2, rows_read: 1 } } as any,
    ]);
    expect(await getUsage(env.DB, "2026-12-14")).toEqual({ yt_units: 0, d1_rows_written: 5, d1_rows_read: 6 });
  });
});
