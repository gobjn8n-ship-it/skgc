import { getState, setState } from "../lib/settings";
import { buildExportRows, toCsv } from "../services/export";
import type { JobCtx } from "./types";

/** KST 00:30 이후 하루 1회: R2에 내보내기 파일 저장, n8n 웹훅 전송 */
export async function dailyExport(ctx: JobCtx): Promise<{ items: number }> {
  const { env, budget, now, day } = ctx;
  const kst = new Date(Date.parse(now) + 9 * 3600000);
  if (kst.getUTCHours() === 0 && kst.getUTCMinutes() < 30) return { items: 0 };
  if (!budget.take(1)) return { items: 0 };
  if ((await getState(env.DB, "last:dailyExport")) === day) return { items: 0 };
  if (!budget.take(5)) return { items: 0 };
  const rows = await buildExportRows(env.DB, now, day);
  const jsonKey = `exports/${day}.json`;
  const csvKey = `exports/${day}.csv`;
  await Promise.all([
    env.DATA.put(jsonKey, JSON.stringify({ date: day, generated_at: now, rows }), { httpMetadata: { contentType: "application/json" } }),
    env.DATA.put(csvKey, toCsv(rows), { httpMetadata: { contentType: "text/csv; charset=utf-8" } }),
  ]);
  await setState(env.DB, "last:dailyExport", day);
  if (env.N8N_WEBHOOK_URL && budget.take(2)) {
    let status = 0;
    try {
      const res = await (ctx.fetchFn ?? fetch)(env.N8N_WEBHOOK_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ date: day, count: rows.length, top: rows.slice(0, 50), json_key: jsonKey, csv_key: csvKey }),
      });
      status = res.status;
    } catch {
      status = 0;
    }
    await setState(env.DB, "webhook", JSON.stringify({ ok: status >= 200 && status < 300, status, at: now }));
  }
  return { items: rows.length };
}
