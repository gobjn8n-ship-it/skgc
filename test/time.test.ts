import { describe, expect, it } from "vitest";
import { addHours, hoursBetween, kstDate } from "../src/lib/time";

describe("time", () => {
  it("kstDate rolls over at 15:00 UTC", () => {
    expect(kstDate(new Date("2026-12-12T15:30:00Z"))).toBe("2026-12-13");
    expect(kstDate(new Date("2026-12-12T14:59:59Z"))).toBe("2026-12-12");
  });
  it("hoursBetween", () => {
    expect(hoursBetween("2026-01-01T00:00:00Z", "2026-01-01T03:00:00Z")).toBe(3);
  });
  it("addHours", () => {
    expect(addHours("2026-01-01T00:00:00Z", 3)).toBe("2026-01-01T03:00:00.000Z");
  });
});
