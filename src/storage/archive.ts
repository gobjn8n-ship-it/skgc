export type RawEntry = { kind: string; params: Record<string, string>; body: unknown };

/** 실행 1회의 유튜브 응답 원본을 R2 객체 하나로 저장하고 키를 돌려준다. */
export async function archiveRaw(bucket: R2Bucket, day: string, runId: number, entries: RawEntry[]): Promise<string | null> {
  if (entries.length === 0) return null;
  const key = `raw/youtube/${day}/${String(runId).padStart(8, "0")}.json`; // 문자열 정렬 = 실행 순서
  await bucket.put(key, JSON.stringify({ runId, day, entries }), { httpMetadata: { contentType: "application/json" } });
  return key;
}
