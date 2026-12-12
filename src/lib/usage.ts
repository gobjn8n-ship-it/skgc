export type Usage = { yt_units: number; d1_rows_written: number; d1_rows_read: number };

export async function addUsage(
  db: D1Database,
  day: string,
  delta: { ytUnits?: number; rowsWritten?: number; rowsRead?: number },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO usage_daily (day, yt_units, d1_rows_written, d1_rows_read) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(day) DO UPDATE SET yt_units = yt_units + ?2, d1_rows_written = d1_rows_written + ?3, d1_rows_read = d1_rows_read + ?4`,
    )
    .bind(day, delta.ytUnits ?? 0, delta.rowsWritten ?? 0, delta.rowsRead ?? 0)
    .run();
}

export async function getUsage(db: D1Database, day: string): Promise<Usage> {
  const r = await db
    .prepare("SELECT yt_units, d1_rows_written, d1_rows_read FROM usage_daily WHERE day = ?")
    .bind(day)
    .first<Usage>();
  return r ?? { yt_units: 0, d1_rows_written: 0, d1_rows_read: 0 };
}

/** 할당량 초과 시 그날 사용량을 상한으로 맞춘다 */
export async function setUnitsAtLeast(db: D1Database, day: string, units: number): Promise<void> {
  await db
    .prepare(
      `INSERT INTO usage_daily (day, yt_units) VALUES (?1, ?2)
       ON CONFLICT(day) DO UPDATE SET yt_units = MAX(yt_units, ?2)`,
    )
    .bind(day, units)
    .run();
}

export async function canSpendUnits(db: D1Database, day: string, units: number, limit: number): Promise<boolean> {
  return (await getUsage(db, day)).yt_units + units <= limit;
}

export async function canWriteSnapshots(db: D1Database, day: string, limit: number): Promise<boolean> {
  return (await getUsage(db, day)).d1_rows_written <= limit;
}

export async function trackMeta(db: D1Database, day: string, result: D1Result | D1Result[]): Promise<void> {
  const list = Array.isArray(result) ? result : [result];
  let w = 0;
  let r = 0;
  for (const x of list) {
    w += x.meta?.rows_written ?? 0;
    r += x.meta?.rows_read ?? 0;
  }
  if (w || r) await addUsage(db, day, { rowsWritten: w, rowsRead: r });
}
