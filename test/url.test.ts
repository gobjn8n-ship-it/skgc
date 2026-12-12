import { describe, expect, it } from "vitest";
import { parseChannelInput } from "../src/lib/url";

describe("parseChannelInput", () => {
  it("handle url", () => expect(parseChannelInput("https://www.youtube.com/@travelkim")).toEqual({ kind: "handle", value: "travelkim" }));
  it("mobile, percent-encoded korean handle, subpath and query", () =>
    expect(parseChannelInput("https://m.youtube.com/@%EC%97%AC%ED%96%89/videos?si=x")).toEqual({ kind: "handle", value: "여행" }));
  it("channel id without scheme and trailing slash", () =>
    expect(parseChannelInput("youtube.com/channel/UC1234567890123456789012/")).toEqual({ kind: "channelId", value: "UC1234567890123456789012" }));
  it("youtu.be", () => expect(parseChannelInput("https://youtu.be/dQw4w9WgXcQ?t=3")).toEqual({ kind: "video", value: "dQw4w9WgXcQ" }));
  it("shorts", () => expect(parseChannelInput("https://www.youtube.com/shorts/abcDEF12345")).toEqual({ kind: "video", value: "abcDEF12345" }));
  it("watch", () => expect(parseChannelInput("https://www.youtube.com/watch?v=abcDEF12345&list=x")).toEqual({ kind: "video", value: "abcDEF12345" }));
  it("legacy /c and /user", () => {
    expect(parseChannelInput("https://www.youtube.com/c/SomeName")).toEqual({ kind: "username", value: "SomeName" });
    expect(parseChannelInput("https://www.youtube.com/user/SomeName")).toEqual({ kind: "username", value: "SomeName" });
  });
  it("bare @handle with spaces", () => expect(parseChannelInput("  @handle  ")).toEqual({ kind: "handle", value: "handle" }));
  it("blank and foreign urls are null", () => {
    expect(parseChannelInput("   ")).toBeNull();
    expect(parseChannelInput("https://example.com")).toBeNull();
  });
});
