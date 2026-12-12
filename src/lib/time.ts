const KST_OFFSET_MS = 9 * 3600 * 1000;

/** KST(UTC+9) 기준 날짜 YYYY-MM-DD */
export function kstDate(d: Date): string {
  return new Date(d.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

export function hoursBetween(aIso: string, bIso: string): number {
  return (Date.parse(bIso) - Date.parse(aIso)) / 3600000;
}

export function addHours(iso: string, h: number): string {
  return new Date(Date.parse(iso) + h * 3600000).toISOString();
}
