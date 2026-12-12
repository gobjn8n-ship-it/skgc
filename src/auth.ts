import type { MiddlewareHandler } from "hono";
import type { Env } from "./env";

/** 길이에 상관없이 일정한 시간으로 문자열 비교 */
export function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export function hasApiToken(header: string | undefined, token: string | undefined): boolean {
  if (!header || !token) return false;
  const m = /^Bearer\s+(.+)$/i.exec(header);
  return !!m && safeEqual(m[1], token);
}

/** admin 경로: 항상 API_TOKEN 필요 */
export const requireApiToken: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  if (!hasApiToken(c.req.header("authorization"), c.env.API_TOKEN)) return c.json({ error: "unauthorized" }, 401);
  await next();
};
