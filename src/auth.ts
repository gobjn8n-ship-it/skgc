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

import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { Hono } from "hono";
import { getState, setState } from "./lib/settings";

const COOKIE = "hvf_session";
const SESSION_DAYS = 30;
const MAX_FAILS = 5;
const LOCK_MINUTES = 10;

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function validSession(value: string | undefined, secret: string | undefined): Promise<boolean> {
  if (!value || !secret) return false;
  const [exp, sig] = value.split(".");
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  return safeEqual(sig, await hmac(secret, exp));
}

/** 화면용 API 인증. AUTH_ENABLED가 "true"일 때만 검사한다. API_TOKEN은 항상 통과. */
export const screenAuth: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  if (c.env.AUTH_ENABLED !== "true") return next();
  if (hasApiToken(c.req.header("authorization"), c.env.API_TOKEN)) return next();
  if (await validSession(getCookie(c, COOKIE), c.env.SESSION_SECRET)) return next();
  return c.json({ error: "unauthorized" }, 401);
};

export const authApi = new Hono<{ Bindings: Env }>();

authApi.post("/login", async (c) => {
  if (c.env.AUTH_ENABLED !== "true") return c.json({ ok: true, auth_enabled: false });
  if (!c.env.DASHBOARD_PASSWORD || !c.env.SESSION_SECRET) return c.json({ error: "DASHBOARD_PASSWORD/SESSION_SECRET이 설정되지 않았습니다" }, 500);
  const state = JSON.parse((await getState(c.env.DB, "login_fail")) ?? '{"count":0,"until":0}') as { count: number; until: number };
  if (state.until > Date.now()) return c.json({ error: "로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요" }, 429);
  const b = await c.req.json<{ password?: unknown }>().catch(() => ({}) as any);
  const pw = typeof b.password === "string" ? b.password : "";
  if (!safeEqual(pw, c.env.DASHBOARD_PASSWORD)) {
    const count = state.count + 1;
    await setState(c.env.DB, "login_fail", JSON.stringify({ count: count >= MAX_FAILS ? 0 : count, until: count >= MAX_FAILS ? Date.now() + LOCK_MINUTES * 60000 : 0 }));
    return c.json({ error: "비밀번호가 틀렸습니다" }, 401);
  }
  await setState(c.env.DB, "login_fail", '{"count":0,"until":0}');
  const exp = String(Date.now() + SESSION_DAYS * 86400000);
  setCookie(c, COOKIE, `${exp}.${await hmac(c.env.SESSION_SECRET, exp)}`, {
    httpOnly: true, secure: true, sameSite: "Lax", path: "/", maxAge: SESSION_DAYS * 86400,
  });
  return c.json({ ok: true });
});

authApi.post("/logout", (c) => {
  deleteCookie(c, COOKIE, { path: "/" });
  return c.json({ ok: true });
});
