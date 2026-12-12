/** 유튜브 응답 원본을 R2에 저장하고 키를 돌려준다. */
export async function archiveRaw(bucket: R2Bucket, day: string, runId: number, kind: string, body: unknown, seq = 1): Promise<string> {
  const key = `raw/youtube/${day}/${runId}-${kind}${seq > 1 ? `-${seq}` : ""}.json`;
  await bucket.put(key, JSON.stringify(body), { httpMetadata: { contentType: "application/json" } });
  return key;
}
