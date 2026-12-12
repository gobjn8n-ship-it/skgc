import { describe, expect, it } from "vitest";
import { isShort, median, nextSnapshotAt, parseIsoDuration, ratio, viewsPerHour } from "../src/lib/metrics";

describe("metrics", () => {
  it("nextSnapshotAt: under 48h → +3h", () =>
    expect(nextSnapshotAt("2026-01-01T00:00:00Z", "2026-01-01T10:00:00Z")).toBe("2026-01-01T13:00:00.000Z"));
  it("nextSnapshotAt: 50h → +24h", () =>
    expect(nextSnapshotAt("2026-01-01T00:00:00Z", "2026-01-03T02:00:00Z")).toBe("2026-01-04T02:00:00.000Z"));
  it("nextSnapshotAt: 8 days → null", () => expect(nextSnapshotAt("2026-01-01T00:00:00Z", "2026-01-09T00:00:00Z")).toBeNull());
  it("viewsPerHour floors elapsed at 1h", () => {
    expect(viewsPerHour(1000, "2026-01-01T00:00:00Z", "2026-01-01T00:10:00Z")).toBe(1000);
    expect(viewsPerHour(1000, "2026-01-01T00:00:00Z", "2026-01-01T04:00:00Z")).toBe(250);
    expect(viewsPerHour(null, "2026-01-01T00:00:00Z", "2026-01-01T04:00:00Z")).toBeNull();
  });
  it("ratio", () => {
    expect(ratio(10, 0)).toBeNull();
    expect(ratio(10, null)).toBeNull();
    expect(ratio(50, 10)).toBe(5);
  });
  it("median", () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBeNull();
  });
  it("isShort", () => {
    expect(isShort(180, 180)).toBe(true);
    expect(isShort(181, 180)).toBe(false);
    expect(isShort(null, 180)).toBe(false);
  });
  it("parseIsoDuration", () => {
    expect(parseIsoDuration("PT1H2M3S")).toBe(3723);
    expect(parseIsoDuration("PT1M5S")).toBe(65);
    expect(parseIsoDuration("P0D")).toBeNull();
    expect(parseIsoDuration(undefined)).toBeNull();
  });
});
