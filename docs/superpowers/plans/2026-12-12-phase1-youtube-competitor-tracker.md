# 1단계 유튜브 경쟁 채널 감시 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 등록한 유튜브 경쟁 채널의 새 영상과 조회수를 자동 수집해 아웃라이어·급상승 영상을 웹 대시보드로 보여 주는 Cloudflare Worker를 만든다.

**Architecture:** Worker 하나(Hono)가 API, 정적 대시보드(Workers Assets), 15분 크론을 맡는다. YouTube Data API 응답 원본은 R2에 보관하고(정본), D1에는 검색·정렬용 목록을 둔다. n8n은 Worker가 매일 보내는 웹훅을 받아 구글 시트에 기록한다.

**Tech Stack:** TypeScript, Hono, Wrangler(v4), Vitest + `@cloudflare/vitest-pool-workers`(D1·R2를 로컬에서 흉내 냄), Node 20+ 스크립트(`scripts/*.mjs`), 프레임워크 없는 HTML/CSS/JS.

**Spec:** `docs/superpowers/specs/2026-12-12-phase1-youtube-competitor-tracker-design.md` (상위: `2026-12-12-hot-video-finder-design.md`)

## Global Constraints

- Cloudflare 무료 플랜 기준. 크론 트리거는 `*/15 * * * *` 하나만 쓴다.
- 유튜브 하루 유닛 상한 기본값 9000. 비용: search.list=100, 나머지(videos/channels/playlistItems)=1.
- D1 하루 쓰기가 80000행을 넘으면 조회수 기록(snapshot)을 건너뛴다.
- 크론 1회 처리 상한: 채널 30개, videos.list 10회.
- "오늘"의 기준은 KST(UTC+9). `usage_daily.day`는 KST 날짜 `YYYY-MM-DD`.
- 모든 시각은 UTC ISO 문자열(`new Date().toISOString()`)로 저장한다.
- ID 형식: 채널 `youtube:UC…`, 영상 `youtube:<videoId>`.
- 쇼츠 판단: `duration_sec <= short_max_sec`(기본 180).
- 조회수 기록 일정: 게시 후 48시간 미만이면 3시간 뒤, 7일 미만이면 24시간 뒤, 이후 중단(NULL).
- 로그인: `AUTH_ENABLED`가 문자열 `"true"`일 때만 화면 인증. n8n·admin 경로는 항상 `Authorization: Bearer ${API_TOKEN}` 확인.
- R2 키: `raw/youtube/{KST날짜}/{runId}-{kind}.json`, `exports/{KST날짜}.json`, `exports/{KST날짜}.csv`.
- 비밀값은 저장소에 넣지 않는다. `.env`, `.dev.vars`는 `.gitignore`에 이미 있다.
- 화면 문구는 한국어.

## Review Focus

1. 채널 입력 형식이 제각각인 경우: `m.youtube.com`, 끝의 `/`, `?si=` 같은 쿼리, 퍼센트 인코딩된 한글 핸들(`/@%EC%97%AC%ED%96%89`), `youtube.com/shorts/ID`, `youtu.be/ID`, 앞뒤 공백·빈 줄 → 모두 올바르게 해석하거나 빈 줄은 무시한다. (Task 2 테스트)
2. 통계가 숨겨진 영상: `likeCount`/`commentCount` 없음, 라이브 예정 영상의 `viewCount` 없음, `duration`이 `P0D` → NULL로 저장하고 크론이 멈추지 않는다. (Task 4 테스트)
3. 구독자 수 비공개(`hiddenSubscriberCount: true`) → `subscribers` NULL, 구독자 대비 배율 NULL, 정렬 시 맨 뒤. (Task 4, Task 9 테스트)
4. 삭제·비공개된 채널로 playlistItems가 404 → 그 채널만 `last_error`를 기록하고 나머지 채널은 계속 처리한다. (Task 6 테스트)
5. 하루 도중 할당량 초과(403 `quotaExceeded`) → 그날 수집을 멈추고(`usage_daily.yt_units`를 상한으로 맞춤) run을 failed로 기록하며 재시도 반복을 하지 않는다. (Task 4, Task 6 테스트)

---

## File Structure

```
package.json, tsconfig.json, vitest.config.ts, wrangler.toml
migrations/0001_init.sql
src/index.ts              Hono 앱 + scheduled 핸들러 연결
src/env.ts                Env 타입
src/lib/time.ts           KST 날짜, 시간 계산
src/lib/url.ts            채널 입력 해석
src/lib/metrics.ts        지표, 쇼츠, 조회수 기록 일정
src/lib/settings.ts       설정 읽기/쓰기(기본값 포함)
src/lib/usage.ts          유닛·D1 사용량 기록과 한도 판단
src/youtube/client.ts     YouTube API 호출(유닛 계산, R2 원본 보관)
src/youtube/normalize.ts  응답 → DB 행
src/storage/archive.ts    R2 원본·내보내기 저장
src/db/repo.ts            D1 쿼리 모음
src/jobs/*.ts             크론 작업들 + scheduler.ts
src/api/*.ts              라우트
src/auth.ts               인증 미들웨어
public/index.html, public/app.js, public/style.css
scripts/setup.mjs, scripts/dev-vars.mjs, scripts/rebuild.mjs
n8n/daily-sheet-export.json
README.md
test/**  (fixtures/ 포함)
```

---

### Task 1: 프로젝트 뼈대, D1 스키마, 테스트 환경

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `wrangler.toml`, `migrations/0001_init.sql`, `src/env.ts`, `src/index.ts`, `src/lib/time.ts`, `test/env.d.ts`, `test/health.test.ts`, `test/time.test.ts`

**Interfaces:**
- Produces:
  - `interface Env { DB: D1Database; DATA: R2Bucket; ASSETS: Fetcher; YOUTUBE_API_KEY: string; API_TOKEN: string; AUTH_ENABLED?: string; DASHBOARD_PASSWORD?: string; SESSION_SECRET?: string; N8N_WEBHOOK_URL?: string }`
  - `src/index.ts` default export `{ fetch: app.fetch, scheduled }`, `export const app: Hono<{ Bindings: Env }>`
  - `kstDate(d: Date): string` (`YYYY-MM-DD`), `hoursBetween(aIso: string, bIso: string): number`, `addHours(iso: string, h: number): string`

- [ ] **Step 1: 의존성과 설정 파일 작성**
  - `package.json` scripts: `dev`=`node scripts/dev-vars.mjs && wrangler dev`, `test`=`vitest run`, `setup`=`node scripts/setup.mjs`, `rebuild`=`node scripts/rebuild.mjs`, `deploy`=`wrangler deploy`.
  - devDependencies: `wrangler`, `vitest`, `@cloudflare/vitest-pool-workers`, `@cloudflare/workers-types`, `typescript`. dependencies: `hono`. vitest 버전은 `@cloudflare/vitest-pool-workers`의 peerDependency에 맞춘다.
  - `wrangler.toml`: `name="hot-video-finder"`, `main="src/index.ts"`, `compatibility_date`는 오늘 날짜, `[assets] directory="./public" binding="ASSETS" not_found_handling="single-page-application"` 그리고 `run_worker_first=["/api/*"]`, `[[d1_databases]] binding="DB" database_name="hot-video-db" database_id="REPLACE_BY_SETUP" migrations_dir="migrations"`, `[[r2_buckets]] binding="DATA" bucket_name="hot-video-data"`, `[triggers] crons=["*/15 * * * *"]`, `[vars] AUTH_ENABLED="false"`.
  - `vitest.config.ts`: `defineWorkersConfig`로 `wrangler.toml`을 쓰고, `readD1Migrations("migrations")`를 `TEST_MIGRATIONS` 바인딩으로 넘겨 setup 파일에서 `applyD1Migrations` 실행.

- [ ] **Step 2: `migrations/0001_init.sql` 작성** — 스펙 6장과 상위 문서 7장 기준. 확정 컬럼:
  - `channels`: 스펙 6장 컬럼 + `last_error TEXT`, `best_ratio_30d REAL`.
  - `videos(id PK, platform, external_id, channel_id, title, url, thumbnail_url, published_at, duration_sec, is_short, tags, views, likes, comments, views_24h_ago, hot_score, next_snapshot_at, first_seen_at, last_fetched_at, found_via)`.
  - `snapshots(video_id, fetched_at, views, likes, comments, PRIMARY KEY(video_id, fetched_at)) WITHOUT ROWID`.
  - `keywords(id INTEGER PK, keyword TEXT NOT NULL, group_name TEXT, active INTEGER DEFAULT 1, last_run_at TEXT, created_at TEXT)`.
  - `groups(name PK, sort_order INTEGER)`에 `('여행',1),('쇼핑',2)`를 INSERT.
  - `runs(id INTEGER PK, kind TEXT, status TEXT, items INTEGER, yt_units INTEGER, error TEXT, r2_keys TEXT, created_at TEXT, finished_at TEXT)`.
  - `usage_daily(day PK, yt_units INTEGER DEFAULT 0, d1_rows_written INTEGER DEFAULT 0, d1_rows_read INTEGER DEFAULT 0)`.
  - `settings(key PK, value TEXT)`.
  - 인덱스: `videos(channel_id, published_at)`, `videos(published_at)`, `videos(hot_score)`, `videos(next_snapshot_at)`, `channels(pool_status, last_checked_at)`, `runs(created_at)`.

- [ ] **Step 3: 실패하는 테스트 작성**
  - `test/health.test.ts`: `GET /api/health` → 200, `{ ok: true }`. 그리고 `SELECT name FROM groups ORDER BY sort_order`가 `['여행','쇼핑']`.
  - `test/time.test.ts`: `kstDate(new Date('2026-12-12T15:30:00Z')) === '2026-12-13'`, `kstDate(new Date('2026-12-12T14:59:59Z')) === '2026-12-12'`, `hoursBetween('2026-01-01T00:00:00Z','2026-01-01T03:00:00Z') === 3`.

- [ ] **Step 4: `npm test` 실행 → FAIL 확인**

- [ ] **Step 5: `src/env.ts`, `src/lib/time.ts`, `src/index.ts`(health 라우트, 빈 `scheduled`) 구현**

- [ ] **Step 6: `npm test` → PASS 확인**

- [ ] **Step 7: 커밋** `git commit -m "feat: 프로젝트 뼈대, D1 스키마, 테스트 환경"`

---

### Task 2: 채널 입력 해석과 지표 계산 (순수 함수)

**Files:**
- Create: `src/lib/url.ts`, `src/lib/metrics.ts`, `test/url.test.ts`, `test/metrics.test.ts`

**Interfaces:**
- Produces:
  - `type ChannelRef = { kind: 'channelId'; value: string } | { kind: 'handle'; value: string } | { kind: 'video'; value: string } | { kind: 'username'; value: string }`
  - `parseChannelInput(line: string): ChannelRef | null` (빈 줄·해석 불가 → `null`)
  - `isShort(durationSec: number | null, shortMaxSec: number): boolean` (null → false)
  - `parseIsoDuration(s: string | undefined): number | null` (`PT1M5S`→65, `P0D`→null, 없음→null)
  - `nextSnapshotAt(publishedAt: string, now: string): string | null`
  - `viewsPerHour(views: number | null, publishedAt: string, now: string): number | null` (경과 시간 최소 1시간)
  - `ratio(a: number | null, b: number | null): number | null` (b가 0, null이면 null)
  - `median(nums: number[]): number | null`

- [ ] **Step 1: 실패하는 테스트 작성**
  - `test/url.test.ts`:
    - `https://www.youtube.com/@travelkim` → `{kind:'handle', value:'travelkim'}`
    - `https://m.youtube.com/@%EC%97%AC%ED%96%89/videos?si=x` → `{kind:'handle', value:'여행'}`
    - `youtube.com/channel/UC1234567890123456789012/` → `{kind:'channelId', value:'UC1234567890123456789012'}`
    - `https://youtu.be/dQw4w9WgXcQ?t=3` → `{kind:'video', value:'dQw4w9WgXcQ'}`
    - `https://www.youtube.com/shorts/abcDEF12345` → `{kind:'video', value:'abcDEF12345'}`
    - `https://www.youtube.com/watch?v=abcDEF12345&list=x` → video `abcDEF12345`
    - `https://www.youtube.com/c/SomeName`, `/user/SomeName` → `{kind:'username', value:'SomeName'}`
    - `@handle` (주소 없이) → handle
    - `'   '`, `'https://example.com'` → `null`
  - `test/metrics.test.ts`:
    - `nextSnapshotAt('2026-01-01T00:00:00Z','2026-01-01T10:00:00Z') === '2026-01-01T13:00:00.000Z'`
    - 게시 50시간 뒤 → now + 24h, 게시 8일 뒤 → `null`
    - `viewsPerHour(1000,'2026-01-01T00:00:00Z','2026-01-01T00:10:00Z') === 1000`, 4시간 뒤 → 250
    - `ratio(10, 0) === null`, `ratio(10, null) === null`, `ratio(50, 10) === 5`
    - `median([5,1,3]) === 3`, `median([1,2,3,4]) === 2.5`, `median([]) === null`
    - `isShort(180,180) === true`, `isShort(181,180) === false`, `isShort(null,180) === false`
    - `parseIsoDuration('PT1H2M3S') === 3723`, `parseIsoDuration('P0D') === null`

- [ ] **Step 2: `npx vitest run test/url.test.ts test/metrics.test.ts` → FAIL 확인**
- [ ] **Step 3: 구현.** URL은 `new URL()`로 해석하되 프로토콜이 없으면 `https://`를 붙인다. 핸들은 `decodeURIComponent` 후 `@` 제거.
- [ ] **Step 4: 테스트 → PASS 확인**
- [ ] **Step 5: 커밋** `feat: 채널 URL 해석과 지표 계산`

---

### Task 3: 설정과 사용량·한도

**Files:**
- Create: `src/lib/settings.ts`, `src/lib/usage.ts`, `test/usage.test.ts`

**Interfaces:**
- Consumes: `kstDate` (Task 1)
- Produces:
  - `const DEFAULT_SETTINGS = { check_interval_hours: 3, short_max_sec: 180, region: 'KR', yt_daily_unit_limit: 9000, d1_daily_write_limit: 80000, snapshot_retention_days: 90, raw_retention_days: 180, seed_results: 25 }`
  - `type Settings = typeof DEFAULT_SETTINGS`
  - `getSettings(db: D1Database): Promise<Settings>` (DB 값이 기본값을 덮어씀, 숫자형은 Number 변환)
  - `putSettings(db: D1Database, patch: Partial<Settings>): Promise<Settings>` (알 수 없는 키 → `Error('unknown setting: x')`)
  - `getState(db, key: string): Promise<string | null>` / `setState(db, key: string, value: string)` — `settings` 테이블에 `state:` 접두사로 저장(작업별 마지막 실행 시각, 웹훅 결과)
  - `addUsage(db, day: string, delta: { ytUnits?: number; rowsWritten?: number; rowsRead?: number }): Promise<void>` (UPSERT)
  - `getUsage(db, day: string): Promise<{ yt_units: number; d1_rows_written: number; d1_rows_read: number }>`
  - `canSpendUnits(db, day: string, units: number, limit: number): Promise<boolean>` (`used + units <= limit`)
  - `canWriteSnapshots(db, day: string, limit: number): Promise<boolean>`
  - `trackMeta(db, day: string, result: D1Result | D1Result[]): Promise<void>` (`meta.rows_written`, `meta.rows_read` 합산)

- [ ] **Step 1: 실패하는 테스트 작성** (`test/usage.test.ts`, 실제 D1 바인딩 사용)
  - 기본 설정 `getSettings(env.DB)` → `yt_daily_unit_limit === 9000`
  - `putSettings(env.DB, { short_max_sec: 60 })` 후 `getSettings` → 60
  - `putSettings(env.DB, { nope: 1 } as any)` → reject `unknown setting: nope`
  - `addUsage(day,{ytUnits:8950})` 후 `canSpendUnits(day,50,9000) === true`, `canSpendUnits(day,51,9000) === false`
  - `addUsage(day,{rowsWritten:80001})` 후 `canWriteSnapshots(day,80000) === false`
- [ ] **Step 2: 실행 → FAIL**
- [ ] **Step 3: 구현**
- [ ] **Step 4: 실행 → PASS**
- [ ] **Step 5: 커밋** `feat: 설정과 사용량 한도`

---

### Task 4: YouTube 클라이언트, 정규화, R2 원본 보관

**Files:**
- Create: `src/youtube/client.ts`, `src/youtube/normalize.ts`, `src/storage/archive.ts`, `test/youtube.test.ts`, `test/fixtures/{channels,playlistItems,videos,search,quotaExceeded}.json`

**Interfaces:**
- Consumes: `addUsage`, `canSpendUnits`, `getSettings`, `kstDate`, `parseIsoDuration`, `isShort`
- Produces:
  - `class QuotaExceededError extends Error {}`, `class NotFoundError extends Error {}`
  - `createYouTube(opts: { env: Env; runId: number; fetchFn?: typeof fetch; now?: () => Date }): YouTube`
  - `interface YouTube { channels(p: { id?: string[]; forHandle?: string; forUsername?: string }): Promise<any[]>; playlistItems(playlistId: string, max: number): Promise<any[]>; videos(ids: string[]): Promise<any[]>; search(p: { q: string; publishedAfter: string; regionCode: string; maxResults: number }): Promise<any[]>; unitsUsed: number; rawKeys: string[] }`
    - 호출 전 `canSpendUnits`가 false면 `QuotaExceededError`를 던진다(호출하지 않음).
    - 호출할 때마다 `addUsage` 하고, 응답 원본을 `archiveRaw`로 R2에 저장한다.
    - 403 `quotaExceeded` 응답 → 그날 `yt_units`를 상한값으로 맞추고 `QuotaExceededError`. 404 → `NotFoundError`.
    - `search`는 `type=video, videoDuration=short, order=viewCount` 고정.
  - `archiveRaw(bucket: R2Bucket, day: string, runId: number, kind: string, body: unknown): Promise<string>` (키 반환, 같은 run·kind가 여러 번이면 `-{n}` 덧붙임)
  - `normalizeChannel(item): ChannelRow`, `normalizeVideo(item, shortMaxSec: number, nowIso: string): VideoRow`
  - `ChannelRow = { id, external_id, handle, name, url, thumbnail_url, subscribers: number|null, uploads_playlist_id }`
  - `VideoRow = { id, external_id, channel_id, title, url, thumbnail_url, published_at, duration_sec: number|null, is_short: 0|1, tags: string, views: number|null, likes: number|null, comments: number|null }` — `url`은 쇼츠면 `https://www.youtube.com/shorts/{id}`, 아니면 `watch?v=`; `tags`는 공백 구분 최대 500자.

- [ ] **Step 1: 실제 API 형식의 fixture JSON 작성.** `videos.json`에는 정상 영상 1개, `likeCount`/`commentCount`가 없는 영상 1개, `viewCount`가 없고 `duration:'P0D'`인 라이브 예정 영상 1개. `channels.json`에는 `hiddenSubscriberCount:true` 채널 1개.
- [ ] **Step 2: 실패하는 테스트 작성** (`fetchFn`은 URL 경로별로 fixture를 돌려주는 가짜)
  - `normalizeVideo` 세 영상 → 첫 번째 `views` 숫자, 두 번째 `likes === null`, 세 번째 `views === null && duration_sec === null && is_short === 0`
  - 숨김 구독자 채널 → `subscribers === null`, `uploads_playlist_id`가 `UU`로 시작
  - `videos(['a','b'])` 한 번 → `unitsUsed === 1`, `getUsage(today).yt_units === 1`, R2에 `raw/youtube/{today}/{runId}-videos.json` 존재
  - `search(...)` → 100유닛 기록
  - 사용량이 8,950일 때 `search` → `QuotaExceededError`, fetch 호출 0회
  - fetch가 403 `quotaExceeded` fixture → `QuotaExceededError`, 이후 `getUsage(today).yt_units === 9000`
- [ ] **Step 3: 실행 → FAIL**
- [ ] **Step 4: 구현.** API 키는 `key` 쿼리로 보낸다. 50개 초과 ID는 호출하는 쪽에서 나눈다(클라이언트는 50개까지만 받음, 초과 시 Error).
- [ ] **Step 5: 실행 → PASS**
- [ ] **Step 6: 커밋** `feat: YouTube 클라이언트와 R2 원본 보관`

---

### Task 5: 저장소 계층과 채널 등록

**Files:**
- Create: `src/db/repo.ts`, `src/services/register.ts`, `src/api/channels.ts`, `test/register.test.ts`
- Modify: `src/index.ts` (라우트 연결)

**Interfaces:**
- Consumes: Task 2~4 전부
- Produces:
  - `upsertChannel(db, row: ChannelRow, extra: { group_name?: string; pool_status?: string; candidate_keyword_id?: number; candidate_video_id?: string }): Promise<D1Result>` — 이미 있는 채널은 정보만 갱신하고 `pool_status`/`group_name`은 `extra`에 값이 있을 때만 바꾼다.
  - `upsertVideos(db, rows: VideoRow[], foundVia: 'pool'|'seed', nowIso: string): Promise<D1Result[]>` — 새 영상은 `first_seen_at=now`, `next_snapshot_at=nextSnapshotAt(published_at, now)`; 기존 영상은 통계·제목만 갱신.
  - `insertSnapshots(db, rows: { video_id; views; likes; comments }[], nowIso): Promise<D1Result[]>` — 직전 기록과 views가 같으면 건너뛴다. 저장한 영상은 `next_snapshot_at`을 갱신하고, 18~30시간 전 기록 중 24시간에 가장 가까운 views로 `views_24h_ago`를 갱신한다.
  - `startRun(db, kind: string): Promise<number>`, `finishRun(db, id, patch: { status: 'succeeded'|'failed'; items?: number; yt_units?: number; error?: string; r2_keys?: string[] })`
  - `registerChannels(env, lines: string[], group: string, opts?: { fetchFn?: typeof fetch }): Promise<{ line: string; result: 'added'|'exists'|'not_found'|'invalid'; channelId?: string; name?: string }[]>` — 등록하면 바로 최근 10개 영상(playlistItems 10 + videos 1회)을 가져와 저장. 후보(`candidate`) 상태 채널을 등록하면 `active`로 바꾸고 `added`.
  - 라우트: `GET /api/channels?status=active|paused|candidate|dismissed&group=`, `POST /api/channels { lines: string[], group: string }`, `PATCH /api/channels/:id { group_name?, pool_status?, memo? }`
- [ ] **Step 1: 실패하는 테스트 작성** (`test/register.test.ts`, 가짜 fetch)
  - `['https://youtube.com/@a', '', 'https://example.com', '@a']` 등록 → 결과 `['added','invalid','exists']` (빈 줄은 결과에서 제외), 영상 10개 저장, 각 영상의 `next_snapshot_at`이 null이 아님(게시 7일 이내 fixture 기준)
  - 가짜 fetch가 forHandle에 빈 items → `not_found`
  - `PATCH` pool_status=`paused` → `GET ?status=paused`에 나옴
  - `PATCH` pool_status=`deleted`(허용 안 되는 값) → 400
- [ ] **Step 2: 실행 → FAIL**
- [ ] **Step 3: 구현**
- [ ] **Step 4: 실행 → PASS**
- [ ] **Step 5: 커밋** `feat: 채널 등록과 저장소 계층`

---

### Task 6: 수집 크론 작업 (새 영상, 통계·기록, 채널 정보, 중앙값)

**Files:**
- Create: `src/jobs/checkChannels.ts`, `src/jobs/refreshStats.ts`, `src/jobs/channelInfo.ts`, `src/jobs/medians.ts`, `src/jobs/scheduler.ts`, `test/jobs.test.ts`
- Modify: `src/index.ts` (`scheduled` → `runScheduled`)

**Interfaces:**
- Consumes: Task 3~5
- Produces:
  - `runScheduled(env: Env, now: Date, opts?: { fetchFn?: typeof fetch }): Promise<{ ran: string[] }>` — 작업 순서: checkChannels → refreshStats → channelInfo → medians → seedSearch → hotScore → cleanup → dailyExport. 작업마다 `getState('last:'+name)`로 주기를 판단한다. `QuotaExceededError`가 나면 남은 YouTube 작업은 건너뛰고, YouTube를 쓰지 않는 작업(hotScore, cleanup, dailyExport)은 계속한다.
  - 주기: checkChannels는 채널별 `last_checked_at`이 `check_interval_hours`보다 오래된 active 채널을 오래된 순으로 최대 30개, refreshStats는 매번(`next_snapshot_at <= now` 또는 `views IS NULL`인 영상을 오래된 순으로 최대 500개 = videos.list 10회), channelInfo는 24시간, medians는 168시간.
  - 각 작업 함수 시그니처: `(env, ctx: { yt: YouTube; settings: Settings; now: string; day: string }) => Promise<{ items: number }>`
  - `checkChannels`: 채널별 try/catch. `NotFoundError` → 그 채널의 `last_error`를 기록하고 계속. 새 영상 ID는 refreshStats가 처리하도록 `views=NULL`로 저장.
  - `refreshStats`: `canWriteSnapshots`가 false면 snapshot은 건너뛰고 영상 통계만 갱신.
  - `medians`: 채널별로 최근 20개 영상(DB 기준, 부족하면 playlistItems 20 + videos로 채움)의 views 중앙값 → `channels.median_views`. 같은 작업에서 `best_ratio_30d`(최근 30일 영상 views/median 최댓값)도 갱신.
  - 각 작업은 `startRun`/`finishRun`으로 기록한다.
- [ ] **Step 1: 실패하는 테스트 작성** (`test/jobs.test.ts`)
  - active 채널 2개(하나는 playlistItems 404) → `runScheduled` 후 정상 채널의 새 영상 저장, 404 채널 `last_error` 기록, run `succeeded`
  - 같은 `now`로 다시 실행 → checkChannels는 채널을 다시 확인하지 않음(유닛 증가 없음)
  - 3시간 뒤 `now` → 다시 확인
  - 사용량을 9,000으로 맞춘 뒤 실행 → YouTube 작업 run `failed`(error에 `quota`), fetch 호출 0회, hotScore는 실행됨
  - `d1_rows_written`을 80,001로 맞춘 뒤 실행 → snapshots 행 수 변화 없음, videos.views는 갱신
  - 한 영상에 24시간 간격 기록 2개 → `views_24h_ago`가 이전 기록 값
- [ ] **Step 2: 실행 → FAIL**
- [ ] **Step 3: 구현** (seedSearch, hotScore, cleanup, dailyExport는 Task 7·8에서 채운다. 지금은 scheduler에서 함수가 등록돼 있지 않으면 건너뛴다.)
- [ ] **Step 4: 실행 → PASS**
- [ ] **Step 5: 커밋** `feat: 채널 수집 크론 작업`

---

### Task 7: 씨앗 키워드 검색, 키워드·그룹 API

**Files:**
- Create: `src/jobs/seedSearch.ts`, `src/api/keywords.ts`, `src/api/groups.ts`, `test/seed.test.ts`
- Modify: `src/jobs/scheduler.ts`, `src/index.ts`

**Interfaces:**
- Consumes: `YouTube.search`, `upsertChannel`, `upsertVideos`, settings
- Produces:
  - `seedSearch(env, ctx)`: 24시간 주기. active 키워드마다 `search({ q, publishedAfter: now-7일, regionCode: settings.region, maxResults: settings.seed_results })` → 영상 통계(videos), 채널 정보(channels) 조회 → 풀에 없는 채널은 `pool_status='candidate'`, `group_name=키워드의 그룹`, `candidate_keyword_id`, `candidate_video_id`(그 채널 영상 중 조회수 최고)로 저장. 이미 active·paused·dismissed인 채널은 상태를 바꾸지 않는다. 영상은 `found_via='seed'`로 저장.
  - `GET/POST/PATCH/DELETE /api/keywords` — POST `{ keyword, group_name }`, 응답에 `estimated_daily_units: 100 + 2`. 빈 키워드 → 400.
  - `GET/POST/DELETE /api/groups` — 그룹에 채널이 있으면 DELETE → 409.
- [ ] **Step 1: 실패하는 테스트 작성** (`test/seed.test.ts`)
  - 키워드 1개, search fixture에 채널 3개(그중 1개는 이미 active) → candidate 2개 생성, active 채널 상태 유지, 유닛 사용량이 102 이상
  - dismissed 채널이 다시 나와도 dismissed 유지
  - `POST /api/keywords {keyword:''}` → 400
  - 채널이 있는 그룹 DELETE → 409
- [ ] **Step 2: 실행 → FAIL**
- [ ] **Step 3: 구현**
- [ ] **Step 4: 실행 → PASS**
- [ ] **Step 5: 커밋** `feat: 씨앗 키워드 검색과 후보 채널`

---

### Task 8: 핫 점수, 정리, 매일 내보내기(R2 + n8n 웹훅), R2 재계산

**Files:**
- Create: `src/db/metricsSql.ts`(views_per_hour·channel_ratio·views_per_sub·growth_24h SQL 조각, Task 9에서 재사용), `src/jobs/hotScore.ts`, `src/jobs/cleanup.ts`, `src/jobs/dailyExport.ts`, `src/services/rebuild.ts`, `src/api/admin.ts`, `scripts/rebuild.mjs`, `test/export.test.ts`
- Modify: `src/jobs/scheduler.ts`, `src/index.ts`

**Interfaces:**
- Produces:
  - `hotScore`(6시간 주기): 최근 7일 영상의 `hot_score = (PERCENT_RANK() OVER (ORDER BY views_per_hour) + PERCENT_RANK() OVER (ORDER BY channel_ratio)) / 2`를 SQL 한 번으로 갱신하고, 7일이 지난 영상은 `hot_score=NULL`. `views_per_hour`는 SQL에서 `views / MAX((julianday(now)-julianday(published_at))*24, 1)`, `channel_ratio`는 `views / NULLIF(median_views,0)`이며, NULL은 0으로 친다.
  - `cleanup`(24시간): `snapshot_retention_days`보다 오래된 snapshots, 30일 지난 runs 삭제.
  - `dailyExport`: KST 00:30 이후이고 `state:last:dailyExport`가 오늘(KST)이 아닐 때 실행. `buildExportRows(db, nowIso): Promise<ExportRow[]>`(최근 7일 영상 + 채널명·그룹·지표). R2 `exports/{day}.json`, `exports/{day}.csv`(UTF-8 BOM, 헤더 한국어) 저장. `N8N_WEBHOOK_URL`이 있으면 `POST {date, count, top: ExportRow[] (hot_score 상위 50), json_key, csv_key}`. 결과(성공/실패, HTTP 상태)를 `state:webhook`에 저장. 웹훅 실패는 run 실패로 만들지 않는다.
  - `ExportRow = { date, group, channel, title, url, published_at, views, subscribers, median_views, views_per_sub, channel_ratio, views_per_hour, growth_24h, hot_score, is_short }`
  - `rebuildFromR2(env, opts: { from?: string; to?: string }): Promise<{ files: number; videos: number }>` — `raw/youtube/` 아래 `videos`·`channels` 원본을 날짜 순으로 읽어 upsert(유튜브 호출 없음). `POST /api/admin/rebuild`(Bearer API_TOKEN 필요). `scripts/rebuild.mjs`는 배포된 Worker 주소와 `.env`의 API_TOKEN으로 이 경로를 호출한다.
  - `GET /api/exports/:date?format=json|csv` → R2 파일, 없으면 404.
- [ ] **Step 1: 실패하는 테스트 작성** (`test/export.test.ts`)
  - 영상 3개(채널 중앙값 있음/없음 섞음) → hotScore 후 7일 이내 영상은 0~1 사이 값, 8일 지난 영상은 NULL
  - now=`2026-12-12T15:29:00Z`(KST 00:29) → export 실행 안 함, `15:31Z` → `exports/2026-12-13.csv` 존재, 첫 3바이트가 BOM, 같은 날 다시 실행해도 웹훅 1회
  - 가짜 웹훅이 500 응답 → `state:webhook`에 실패 기록, dailyExport run은 `succeeded`
  - R2에 videos 원본 1개를 넣고 D1을 비운 뒤 `rebuildFromR2` → 영상 복구
  - `POST /api/admin/rebuild` 토큰 없음 → 401
- [ ] **Step 2: 실행 → FAIL**
- [ ] **Step 3: 구현**
- [ ] **Step 4: 실행 → PASS**
- [ ] **Step 5: 커밋** `feat: 핫 점수, 매일 내보내기, R2 재계산`

---

### Task 9: 조회 API와 인증 미들웨어

**Files:**
- Create: `src/auth.ts`, `src/api/videos.ts`, `src/api/overview.ts`, `src/api/status.ts`, `src/api/settings.ts`, `test/api.test.ts`
- Modify: `src/index.ts`

**Interfaces:**
- Produces:
  - `authMiddleware`: 화면용 경로(`/api/*`, `/api/admin/*` 제외)는 `AUTH_ENABLED==='true'`일 때만 쿠키를 검사하고, 아니면 통과시킨다. `Authorization: Bearer API_TOKEN`이 맞으면 항상 통과. `/api/admin/*`은 Bearer만 허용. 비교는 상수 시간으로. `POST /api/login {password}`는 HMAC(SESSION_SECRET) 서명 쿠키 `hvf_session`(HttpOnly; Secure; SameSite=Lax; 30일)를 발급하고, 실패 5회면 10분 잠금(`state:login_fail`). `POST /api/logout`은 쿠키를 삭제한다.
  - `GET /api/videos` 쿼리: `group`, `channel_id`, `form=short|long|all`(기본 all), `period=24h|7d|30d`(기본 7d, 게시일 기준), `min_views`, `q`(제목 LIKE), `sort=hot|channel_ratio|views_per_sub|views_per_hour|growth_24h|views|newest`(기본 hot), `limit`(기본 50, 최대 100), `offset`, `format=json|csv`. 응답 `{ items: VideoView[], total }`. 지표가 NULL인 행은 정렬 기준과 상관없이 뒤로 보낸다(`ORDER BY x IS NULL, x DESC`). 그룹과 채널 정보는 JOIN으로 붙이고, active·paused 채널 영상만 포함한다(후보 채널 영상은 제외).
  - `VideoView = VideoRow + { channel_name, group_name, subscribers, median_views, views_per_sub, channel_ratio, views_per_hour, growth_24h, hot_score }`
  - `GET /api/videos/:id` → `{ video: VideoView, snapshots: {fetched_at, views}[] }`
  - `GET /api/overview?group=&form=` → `{ outliers: VideoView[10] (7일, channel_ratio), rising: VideoView[10] (growth_24h), fresh: VideoView[10] (48시간, views_per_hour) }`
  - `GET /api/status` → `{ day, yt_units, yt_limit, d1_rows_written, d1_write_limit, last_run: {kind,status,finished_at}|null, webhook: {ok, status, at}|null, auth_enabled }`
  - `GET/PUT /api/settings` → `putSettings` 사용, 잘못된 키 400.
- [ ] **Step 1: 실패하는 테스트 작성** (`test/api.test.ts`, 시드 데이터를 직접 INSERT)
  - `sort=views_per_sub`일 때 구독자 NULL 영상이 마지막
  - `form=short`이면 is_short=1만, `group=쇼핑`이면 쇼핑 채널만, `period=24h` 범위 밖 제외, 후보 채널 영상 제외
  - `limit=500` → 100개로 제한, `format=csv` → `text/csv`
  - `AUTH_ENABLED='false'` → `/api/videos` 200. `'true'` → 쿠키 없으면 401, 올바른 비밀번호로 로그인 → 200, 6번째 실패 → 429
  - `/api/admin/rebuild`는 `AUTH_ENABLED='false'`여도 토큰 없으면 401
  - `PUT /api/settings {nope:1}` → 400
- [ ] **Step 2: 실행 → FAIL**
- [ ] **Step 3: 구현** (지표 SQL은 Task 8에서 만든 `src/db/metricsSql.ts`를 쓴다)
- [ ] **Step 4: 실행 → PASS**
- [ ] **Step 5: 커밋** `feat: 조회 API와 인증 토글`

---

### Task 10: 웹 대시보드

**Files:**
- Create: `public/index.html`, `public/app.js`, `public/style.css`, `test/assets.test.ts`

**Interfaces:**
- Consumes: Task 5·7·9의 API (위 형식 그대로)

- [ ] **Step 1: 실패하는 테스트 작성** — `GET /`(ASSETS)가 200이고 `<title>핫 영상 파인더</title>`를 포함, `GET /#/videos` 같은 SPA 경로도 index.html
- [ ] **Step 2: 실행 → FAIL**
- [ ] **Step 3: 구현** — 스펙 8장 그대로:
  - 해시 라우팅: `#/home`(기본), `#/videos`, `#/channels`, `#/settings`
  - 상단 상태 줄은 `/api/status`를 60초마다 갱신. 유닛·쓰기가 한도의 80% 이상이면 주황, 100%면 빨강. 웹훅 마지막 결과를 표시.
  - 홈: 그룹·형태 토글, 3개 Top 10 목록, 행마다 인라인 SVG 스파크라인(`/api/videos/:id`를 필요할 때 불러옴)
  - 영상: 필터·정렬 폼(URL 해시 쿼리와 동기화), 표(폭 768px 미만에서는 카드), [더 보기], [CSV]는 같은 조건에 `format=csv`. 행 클릭 → 상세 패널(그래프, 태그, 유튜브 열기). [분석 요청] 버튼은 만들지 않는다.
  - 채널: 탭(감시 중/일시 정지/후보), 여러 줄 URL 입력 + 그룹 선택 → 줄별 결과 표시. 후보 탭은 [승인(그룹 선택)]=`PATCH pool_status=active` / [무시]=`dismissed`. 메모는 인라인 편집.
  - 설정: 키워드 목록·추가(하루 예상 유닛 표시), 그룹 추가·삭제, 숫자 설정 폼
  - `AUTH_ENABLED`가 켜져 있고 401을 받으면 로그인 화면을 보여 준다.
  - 숫자 표시는 한국식(1.2만, 45만), 시각은 "3시간 전" 형태. 다크 모드는 `prefers-color-scheme`.
- [ ] **Step 4: 테스트 PASS 확인 후 `wrangler dev`로 직접 띄워 확인** — 로컬 D1에 테스트 시드 데이터(`scripts/seed-local.sql`)를 넣고, Playwright 스크린샷 4장(홈/영상/채널/설정, 폭 1280과 390)으로 화면이 깨지지 않는지 본다.
- [ ] **Step 5: 커밋** `feat: 웹 대시보드`

---

### Task 11: 설치 스크립트, n8n 워크플로, README

**Files:**
- Create: `scripts/setup.mjs`, `scripts/dev-vars.mjs`, `scripts/lib/env.mjs`, `scripts/seed-local.sql`(Task 10에서 만들었다면 재사용), `n8n/daily-sheet-export.json`, `README.md`, `test/scripts.test.mjs`(node:test)

**Interfaces:**
- Produces:
  - `scripts/lib/env.mjs`: `parseEnv(text: string): Record<string,string>`, `missingRequired(env, keys: string[]): string[]`, `upsertEnvLine(text: string, key: string, value: string): string`
  - `dev-vars.mjs`: `.env`에서 Worker용 키(`YOUTUBE_API_KEY, API_TOKEN, AUTH_ENABLED, DASHBOARD_PASSWORD, SESSION_SECRET, N8N_WEBHOOK_URL`)만 골라 `.dev.vars`로 쓴다.
  - `setup.mjs` 순서(스펙 12장): ① 필수 값 확인(`CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, YOUTUBE_API_KEY, API_TOKEN`), 없으면 목록을 출력하고 종료 코드 1 ② `wrangler d1 list --json`에 `hot-video-db`가 없으면 `wrangler d1 create hot-video-db`, ID를 `wrangler.toml`의 `REPLACE_BY_SETUP` 또는 기존 ID 자리에 기록 ③ `wrangler r2 bucket list`에 없으면 `wrangler r2 bucket create hot-video-data` ④ `wrangler d1 migrations apply hot-video-db --remote` ⑤ R2 수명 주기 규칙 `raw/` 180일(`wrangler r2 bucket lifecycle add`) ⑥ 비밀값을 `wrangler secret bulk`로 등록(빈 값 제외) ⑦ `wrangler deploy` 후 출력에서 `*.workers.dev` 주소를 찾아 표시 ⑧ `N8N_API_KEY`가 있으면 `POST {N8N_BASE_URL}/api/v1/workflows`(헤더 `X-N8N-API-KEY`)로 `n8n/daily-sheet-export.json`을 등록하고, 웹훅 경로로 `N8N_WEBHOOK_URL`을 만들어 `.env`에 기록한 뒤 ⑥을 다시 실행하고 다시 배포. 실패하면 수동 가져오기 방법을 출력. 모든 단계는 다시 실행해도 안전해야 한다.
  - `n8n/daily-sheet-export.json`: Webhook(POST, 경로 `hot-video-daily`) → Code(`top` 배열을 행으로 펼침) → Google Sheets(Append, 시트 ID와 인증은 비워 둠).
- [ ] **Step 1: 실패하는 테스트 작성** (`test/scripts.test.mjs`, `node --test`) — `parseEnv`가 주석·빈 줄·`=`가 들어간 값·따옴표를 처리하는지, `missingRequired`, `upsertEnvLine`이 기존 줄을 바꾸고 없으면 추가하는지
- [ ] **Step 2: 실행 → FAIL** (`node --test test/scripts.test.mjs`)
- [ ] **Step 3: 구현.** `package.json`의 `test`를 `vitest run && node --test test/scripts.test.mjs`로 바꾼다.
- [ ] **Step 4: 실행 → PASS.** `setup.mjs`는 `.env`가 비어 있으면 필요한 키 목록을 출력하고 종료 코드 1로 끝나는지 직접 실행해서 확인한다.
- [ ] **Step 5: README 작성(한국어)** — 0단계 안내(Creative Center, 데이터랩), `.env` 채우기, Cloudflare API 토큰 권한, `npm install && npm run setup`, n8n에서 시트 인증 연결, 로컬 실행(`npm run dev`), 로그인 켜기(`AUTH_ENABLED=true`), 로그인을 끈 상태의 위험과 Cloudflare Access로 막는 방법, `npm run rebuild`, 유닛 사용량 표.
- [ ] **Step 6: 커밋** `feat: 설치 스크립트, n8n 워크플로, README`

---

## 최종 확인

- [ ] `npm test` 전체 통과
- [ ] `npx tsc --noEmit` 오류 없음
- [ ] `wrangler deploy --dry-run` 성공
- [ ] 스펙 3장 포함 항목이 모두 구현됐는지 대조
