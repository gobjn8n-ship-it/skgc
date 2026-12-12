export type ChannelRef =
  | { kind: "channelId"; value: string }
  | { kind: "handle"; value: string }
  | { kind: "video"; value: string }
  | { kind: "username"; value: string };

const YT_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtu.be"]);

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** 채널 입력 한 줄을 해석한다. 빈 줄이나 해석할 수 없는 값은 null. */
export function parseChannelInput(line: string): ChannelRef | null {
  const raw = line.trim();
  if (!raw) return null;
  if (raw.startsWith("@")) {
    const h = safeDecode(raw.slice(1)).split(/[/?#\s]/)[0];
    return h ? { kind: "handle", value: h } : null;
  }
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (!YT_HOSTS.has(host)) return null;
  const parts = url.pathname.split("/").filter(Boolean).map(safeDecode);
  if (host.endsWith("youtu.be")) return parts[0] ? { kind: "video", value: parts[0] } : null;
  const [first, second] = parts;
  if (!first) return null;
  if (first.startsWith("@")) return first.length > 1 ? { kind: "handle", value: first.slice(1) } : null;
  if (first === "channel" && second) return { kind: "channelId", value: second };
  if ((first === "shorts" || first === "live" || first === "embed") && second) return { kind: "video", value: second };
  if (first === "watch") {
    const v = url.searchParams.get("v");
    return v ? { kind: "video", value: v } : null;
  }
  if ((first === "c" || first === "user") && second) return { kind: "username", value: second };
  return null;
}
