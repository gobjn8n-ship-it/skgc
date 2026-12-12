/*
 * 지표 SQL 조각. v = videos, c = channels 별칭, now = 현재 시각 자리표시자(예: "?1").
 * 핫 점수 계산(hotScore)과 조회 API(videos)가 같은 식을 쓴다.
 */
export const viewsPerHourSql = (now: string) => `(CAST(v.views AS REAL) / MAX((julianday(${now}) - julianday(v.published_at)) * 24, 1))`;
export const channelRatioSql = `(CAST(v.views AS REAL) / NULLIF(c.median_views, 0))`;
export const viewsPerSubSql = `(CAST(v.views AS REAL) / NULLIF(c.subscribers, 0))`;
export const growth24hSql = `(v.views - v.views_24h_ago)`;
