# 핫 영상 파인더 설계서

작성일: 2026-12-12 · 버전 2 · 상태: 사용자 승인 대기

## 1. 요약

유튜브·인스타그램 릴스·틱톡에서 **지금 뜨기 시작하는 영상**을 찾아 웹 대시보드로 보여 주는 개인용 도구다.

- **찾는 방식**: 키워드 검색으로 채널을 발견하고(씨앗), 발견한 채널들을 **채널 풀**에 넣어 새 영상과 조회수를 계속 추적한다(핵심).
- **수집 경로 세 가지**
  - 유튜브: 공식 API(무료).
  - 인스타·틱톡: **집 미니PC의 수집기**(Docker. yt-dlp, TikTokApi, Instaloader). 무료다.
  - 수집기가 실패하거나 꺼져 있으면 **Apify**(유료, 월 예산 한도)가 대신한다. Apify는 키워드 수집만 대신한다.
- **저장과 화면**: Cloudflare **Worker 하나**가 API, 대시보드, 크론을 맡는다. 표 데이터는 **D1**, 원본 JSON과 인스타·틱톡 썸네일은 **R2**에 저장한다. **Cloudflare 무료 플랜 한도 안에서 운영**한다.
- **n8n**: 구글 시트로 매일 내보내기, Outline 주간 리포트만 맡는다.

## 2. 목적과 배경

- 콘텐츠 기획을 위해 "작은 채널인데 비정상적으로 잘 되는 영상", "막 올라와서 조회수가 가파르게 오르는 영상", "특정 키워드·기간에 뜬 영상"을 빨리 찾고 싶다.
- 키워드 검색만으로는 대형 채널과 이미 뜬 영상만 보이고, 비슷한 주제의 영상을 놓친다. 그래서 채널 풀 감시를 핵심으로 한다.
- 사용자는 **본인 한 명**이다.

## 3. 목표 / 비목표 / 실패 조건

**목표 (v1)**
1. 채널 풀: 키워드 검색 결과의 채널을 자동으로 추가하고, 화면에서 제외하거나 직접 추가할 수 있다. 풀에 있는 채널의 새 영상을 정기적으로 수집한다.
2. 조회수 추적: 새 영상의 조회수를 일정 기간 반복 기록해 급상승을 감지한다.
3. 지표와 정렬: 조회수, 구독자 대비 배율, 채널 평균 대비 배율, 시간당 조회수, 24시간 증가량.
4. 필터: 플랫폼, 영상 형태(유튜브 쇼츠/일반/전체), 키워드, 채널, 기간(게시일 또는 발견일 기준), 구독자 상한, 최소 조회수.
5. 유튜브 카테고리별 인기 급상승(mostPopular) 수집.
6. 키워드 자동 제안: 아웃라이어 영상의 제목·태그에서 자주 나오는 단어를 후보로 보여 준다.
7. 웹 대시보드(11장).
8. 비용·한도 보호: 유튜브 유닛, Apify 예산, D1 쓰기량.
9. n8n: 구글 시트 매일 내보내기, Outline 주간 리포트.

**비목표 (v1에서 하지 않음)**
- 텔레그램 알림, AI 분석, 여러 사용자 → v2(17장)
- 영상 파일 다운로드(용량·저작권 문제)
- Apify로 채널 풀 감시(비용 문제)

**실패 조건 (기능이 돌아가도 실패로 본다)**
- 사용자 모르게 Apify 비용이 월 한도를 넘는 경우
- **본인 계정**이 제재받는 경우. 수집에는 부계정만 쓴다.
- D1 무료 한도를 넘어 하루 중간에 대시보드가 멈추는 경우
- 유튜브 유닛을 다 써서 하루 종일 유튜브 수집이 멈추는 경우

## 4. 제약 사항

| 대상 | 제약 | 대응 |
|---|---|---|
| YouTube Data API | 하루 10,000유닛. search.list는 1회 100유닛에 최대 50개. videos.list·channels.list·playlistItems.list는 1회 1유닛에 최대 50개 | 하루 9,000유닛을 상한으로 두고, 사용량을 D1에 기록한다 |
| TikTok·Instagram 공식 API | 트렌드 탐색 용도로 쓸 수 없다 | 집 수집기를 1순위, Apify를 폴백으로 둔다 |
| D1 무료 | DB당 500MB. 하루 쓰기·읽기 한도가 있고, 넘으면 00:00 UTC까지 쿼리 불가 | **하루 쓰기 목표 5만 행 이하**. D1 응답의 `meta.rows_written`와 `meta.rows_read`를 합산해 기록한다. 쓰기가 8만 행을 넘으면 조회수 기록을 건너뛴다. 읽기를 줄이기 위해 대시보드 조회는 항상 인덱스를 타고 기간을 제한한다(기본 7일, 최대 30일). 핫 점수는 미리 계산해 저장한다. 정확한 무료 한도는 구현 시 공식 문서로 확인한다(쓰기 10만 행/일, 읽기 500만 행/일로 알고 있으나 미확인) |
| Workers 무료 | 하루 요청 수 한도, 요청당 CPU 시간이 짧다(10ms로 알고 있으나 미확인) | 크론은 하나(15분 간격)만 쓴다. 한 번의 실행에서 처리하는 양을 작게 나누고, 수집기 결과는 50건 단위로 받는다. **Worker는 압축(gzip)을 하지 않는다.** 원본 JSON은 수집기가 압축해서 보내고, Worker는 그대로 R2에 넣는다. Apify 원본은 저장하지 않는다. 순위 계산 같은 무거운 작업은 SQL(D1)에서 한다. 그래도 CPU 한도에 걸리면 유료로 전환한다(5장) |
| R2 무료 | 월 10GB, 쓰기 100만 회, 읽기 1,000만 회 | 인스타·틱톡 썸네일과 필드를 줄인 JSON만 저장한다. 예상 월 1GB 미만 |
| 인스타 | 익명 요청은 금방 막히고, 로그인하면 계정 제재 위험이 있다 | 부계정을 쓰고, 요청 사이 간격과 하루 상한을 둔다 |
| 틱톡(TikTokApi) | 브라우저 세션(ms_token) 기반이라 자주 깨진다 | 실패하면 Apify로 넘긴다(키워드 작업만). 실패 상황은 대시보드에 표시한다 |
| 집 미니PC | 꺼지거나 인터넷이 끊길 수 있다. 외부에서 접속할 수 없다 | 수집기가 Worker에 할 일을 **물어 가는 방식**이라 포트를 열 필요가 없다. 응답(하트비트)이 끊기면 Worker가 알아채고 폴백한다 |

### 무료 플랜 기준 운영 규모 (기본값, 설정에서 변경 가능)

| 항목 | 기본값 |
|---|---|
| 유튜브 채널 풀 상한 | 300개, 6시간마다 새 영상 확인(하루 약 1,200유닛) |
| 인스타·틱톡 계정 풀 상한 | 각 50개, 하루 1회 확인 |
| 풀 자동 추가 | 키워드 검색 1회당 새 채널 최대 5개(그 검색에서 시간당 조회수가 높은 영상의 채널 순) |
| 인스타 조회수 기록 | 하루 1회, 시간당 조회수 상위 30개 영상만(요청 상한 때문) |
| 틱톡 조회수 기록 | 일반 일정과 같음. 하루 최대 1,000개 URL |
| 감시 키워드 | 10개. 유튜브는 하루 2회 최신순 검색(약 2,000유닛). 인스타·틱톡 해시태그는 하루 1회 20건. 키워드마다 우선순위(1~3)가 있다 |
| 조회수 기록 | 게시 후 48시간까지 6시간마다, 7일까지 하루 1회, 이후 중단 |
| 보관 | 조회수 기록 90일, 영상·채널 정보는 계속 보관 |

예상 사용량: 새 영상 하루 약 650개, 유튜브 하루 약 3,500유닛, D1 쓰기 하루 약 3~5만 행, D1 크기는 90일 후 약 150~250MB, R2는 월 약 0.3~0.6GB.

## 5. 접근 방식 (검토한 안과 결정)

**데이터 출처 — 결정: 유튜브는 공식 API, 인스타·틱톡은 집 수집기 + Apify 폴백**
- Apify만 쓰는 안: 안정적이지만 채널 풀 감시까지 하면 월 예산을 금방 넘는다.
- 집 수집기만 쓰는 안: 무료지만 깨지면 데이터가 비어 버린다.
- 결정한 조합: 평소에는 무료로 운영하고, 깨지면 키워드 수집만 Apify로 유지한다.
- 브라우저 에이전트(ego lite 등): 맥 전용이고 불안정해서 제외한다.

**찾는 방식 — 결정: 키워드는 씨앗, 채널 풀 감시가 핵심**
- 키워드만 쓰는 안: 첫날부터 결과가 나오지만 대형 채널에 치우치고, 비슷한 주제를 놓친다.
- 채널 풀 중심: 작은 채널의 아웃라이어와 급상승을 잡는다. 처음 1~2주는 데이터가 쌓이는 기간이다.

**시스템 구조 — 결정: Worker 중심, 수집기가 할 일을 물어 가는 방식(pull)**
- n8n 중심: 예산·한도 관리와 이력 계산이 어렵다.
- Worker가 수집기를 직접 호출(push): 집 PC를 외부에 열어야 한다(터널이나 포트포워딩 필요).
- 수집기가 물어 가는 방식(pull, 결정): 외부 노출이 없다. PC가 꺼져도 Worker가 알아챈다.

**Cloudflare 플랜 — 결정: 무료로 축소해서 시작**
- CPU, 쓰기, 읽기 한도에 자주 걸리면 사용자에게 유료 전환을 제안한다(대시보드 상태 줄에 표시).
- 한도가 차면 Workers 유료($5/월)로 올리고 4장의 기본값을 늘린다.

## 6. 시스템 구조

```
                         ┌──────── Cloudflare ────────┐
[브라우저 대시보드] ───────> │ Worker (API + 화면 + 크론)   │ ──> YouTube Data API
[n8n (미니PC)] ─API토큰──> │   ├ D1: 표 데이터           │ ──> Apify (폴백, 비동기)
                         │   └ R2: JSON, 썸네일        │
                         └──────────▲─────────────────┘
                                    │ 할 일 가져가기 / 결과 보내기 (HTTPS, 수집기 토큰)
                         [수집기 (미니PC Docker)]
                           yt-dlp · TikTokApi(Playwright) · Instaloader(부계정)
```

### 6.1 Worker
- TypeScript, Hono(라우팅), Wrangler, Vitest.
- `fetch`: API와 대시보드 화면. `scheduled`: 크론 하나(15분마다). 작업마다 실행 주기는 D1에 저장된 마지막 실행 시각으로 판단한다.

### 6.2 크론 작업

| 작업 | 주기 | 내용 |
|---|---|---|
| 유튜브 키워드 검색 | 12시간 | 활성 키워드마다 search.list(order=date, publishedAfter=48시간 전, maxResults=50, regionCode) → 새 채널은 풀에 자동 추가(상한 안에서) |
| 유튜브 채널 풀 확인 | 6시간 | 채널마다 업로드 재생목록(playlistItems) 최신 10개 → 새 영상 저장. 한 번에 다 못 하면 다음 실행에서 이어서 한다 |
| 유튜브 통계 보강 | 매번 | 새 영상과 조회수 기록 대상 영상을 videos.list로 50개씩 처리(조회수, 길이, 태그). 새 채널은 channels.list(구독자 수) |
| 유튜브 채널 중앙값 | 7일 | 채널 최근 20개 영상의 조회수 중앙값 |
| 유튜브 인기 급상승 | 6시간 | 카테고리별 videos.list chart=mostPopular, regionCode. 이 결과의 채널은 풀에 자동 추가하지 않는다(풀이 분야 밖으로 퍼지지 않게) |
| 인스타·틱톡 작업 만들기 | 24시간 | 계정 확인 작업과 해시태그 작업을 jobs 테이블에 넣는다 |
| 인스타·틱톡 조회수 기록 작업 | 6시간 | 기록 대상 영상의 URL을 묶어 `refresh_urls` 작업을 만든다(yt-dlp) |
| 폴백 판단 | 매번 | 수집기 하트비트가 30분 넘게 없거나, 키워드 작업이 2번 실패하면 그 작업을 Apify로 실행한다(예산 확인 후) |
| Apify 결과 회수 | 매번 | 진행 중인 실행의 상태 확인 → 끝났으면 저장하고 비용을 기록 |
| 정리 | 하루 1회 | 90일 지난 조회수 기록, 30일 지난 완료 작업 삭제 |

### 6.2.1 채널 풀이 가득 찼을 때 (교체 규칙)
- 직접 추가한 채널(`manual`)은 자동으로 빠지지 않는다.
- 자동 추가 후보가 생겼는데 풀이 가득 차 있으면, 자동 추가 채널 중 **성과 점수가 가장 낮은 채널**과 비교한다. 후보가 더 높으면 기존 채널을 `retired`로 바꾸고 후보를 넣는다. 성과 점수는 최근 30일 영상의 채널 평균 대비 배율 최댓값이고, 30일 동안 새 영상이 없으면 0으로 본다.
- 풀에 들어온 지 14일이 안 된 채널은 빠지지 않는다(평가할 데이터가 쌓이는 기간).
- 빠진 채널은 [채널 풀] 화면의 "빠진 채널" 필터로 볼 수 있고, 복원할 수 있다.

### 6.3 수집기 (미니PC Docker)
- Python 3.12 컨테이너 하나. n8n과 같은 docker-compose에 추가하거나 별도 compose 파일로 둔다. 저장소의 `collector/` 폴더에 Dockerfile과 compose 예시를 제공한다.
- 동작 순서
  1. 2분마다 `POST /api/collector/heartbeat`
  2. `POST /api/collector/jobs/lease`로 작업을 최대 5개 가져온다. 가져간 작업에는 처리 기한(lease)을 건다.
  3. 작업을 실행한다.
  4. 결과를 `POST /api/collector/results`로 50건씩 보낸다.
  5. 썸네일은 이미지를 받아 `PUT /api/collector/thumb/:videoId`로 올린다. Worker가 R2에 저장한다.
- 작업 종류와 도구

| 작업 | 1순위 도구 | 실패하면 |
|---|---|---|
| tiktok_hashtag(키워드) | TikTokApi | Apify(예산 안에서) |
| tiktok_user(계정 풀) | TikTokApi → yt-dlp | 건너뛰고 다음 주기에 다시 시도 |
| instagram_hashtag(키워드) | Instaloader(부계정) | Apify(예산 안에서) |
| instagram_user(계정 풀) | Instaloader(부계정) | 건너뛰고 다음 주기에 다시 시도 |
| refresh_urls(조회수 기록) | yt-dlp(인스타는 부계정 쿠키) | 건너뜀 |

- **비밀값은 미니PC의 `.env`와 볼륨에만 둔다**: `WORKER_URL`, `COLLECTOR_TOKEN`, TikTok `ms_token`, 인스타 부계정 세션 파일. Worker와 저장소에는 넣지 않는다.
- **인스타 보호 장치(기본값)**: 요청 사이 20~40초 무작위 대기, 하루 요청 상한 300회. 작업 종류별 몫을 나눈다: 계정 확인 150, 해시태그 50, 조회수 기록 100. 401, 429, 확인 요청(checkpoint)을 받으면 인스타 작업을 24시간 멈추고 대시보드에 표시한다.
- **로그 기록**: 작업마다 도구, 걸린 시간, 결과, 오류 메시지를 결과와 함께 보낸다.

### 6.4 Apify 폴백
- 설정값: `APIFY_TOKEN`, `APIFY_TIKTOK_ACTOR`, `APIFY_INSTAGRAM_ACTOR`. **결과당·이벤트당 과금 액터만** 쓴다.
- 실행 순서
  1. 이번 달 사용액 + 예상 비용이 월 예산(기본 $5)을 넘으면 실행하지 않고 `skipped_budget`으로 기록한다.
  2. 같은 플랫폼·검색어로 24시간 안에 성공한 결과가 있으면 실행하지 않고 `cached`로 기록한다.
  3. `POST /v2/acts/{actor}/runs?maxItems={n}&maxTotalChargeUsd={max(예상×1.5, 0.5)}`로 실행한다.
  4. 다음 크론에서 결과를 회수한다.
- **예산이 모자랄 때**: 키워드 우선순위가 높은 순서로 실행하고, 예산이 다 떨어지면 그달 폴백은 멈춘다. 대시보드에 "Apify 예산 소진" 경고를 띄운다. 자동으로 예산을 늘리지는 않는다.
- **참고**: Instaloader의 해시태그 수집은 오래전부터 불안정하다고 알려져 있다. 그래서 인스타 키워드 수집은 상당 부분 Apify로 넘어갈 수 있다. 인스타 키워드 5개 × 20건 × 30일 = 3,000건이면 액터 단가에 따라 월 약 $1.5~$7이다.
- 실제 비용은 실행 정보에 담긴 사용 금액(`usageTotalUsd`로 예상, 구현 시 확인)으로 기록한다. 값이 없으면 건수 × 단가로 추정한다.
- 액터별 어댑터(입력 만들기, 결과 정규화)를 둔다. **수집기 결과와 Apify 결과는 같은 정규화 형식**으로 저장한다.

## 7. 데이터 모델 (D1)

```sql
channels(
  id TEXT PRIMARY KEY,              -- "youtube:UCxxx" / "tiktok:handle" / "instagram:handle"
  platform TEXT, external_id TEXT, handle TEXT, name TEXT, url TEXT,
  subscribers INTEGER,              -- 모르면 NULL
  median_views INTEGER,             -- 모르면 NULL
  pool_status TEXT,                 -- 'active' | 'excluded' | 'retired'(교체로 빠짐) | 'none'(풀 밖)
  pool_score REAL,                  -- 교체 판단용 성과 점수
  pool_added_at TEXT,
  pool_source TEXT,                 -- 'keyword' | 'manual' | 'trending'
  source_keyword_id INTEGER,
  last_checked_at TEXT, created_at TEXT, updated_at TEXT
)
videos(
  id TEXT PRIMARY KEY,              -- "youtube:VIDEOID"
  platform TEXT, external_id TEXT, channel_id TEXT,
  title TEXT, url TEXT,
  thumbnail_url TEXT,               -- 유튜브: 원본 URL / 인스타·틱톡: "/thumb/<key>"
  published_at TEXT, duration_sec INTEGER,
  is_short INTEGER,                 -- 유튜브: 길이 180초 이하면 1. 인스타·틱톡은 항상 1
  tags TEXT,                        -- 키워드 제안용(공백 구분, 최대 500자)
  views INTEGER, likes INTEGER, comments INTEGER,
  views_24h_ago INTEGER,            -- 정렬 속도를 위해 저장하는 값
  hot_score REAL,                   -- 크론에서 미리 계산(최근 7일 영상만, 그 외 NULL)
  track_until TEXT,                 -- 조회수 기록을 멈추는 시각(게시 후 7일)
  next_snapshot_at TEXT,
  first_seen_at TEXT, last_fetched_at TEXT,
  found_via TEXT                    -- 'keyword' | 'pool' | 'trending'
)
video_keywords(video_id TEXT, keyword_id INTEGER, PRIMARY KEY(video_id, keyword_id))
snapshots(video_id TEXT, fetched_at TEXT, views INTEGER, likes INTEGER, comments INTEGER,
          PRIMARY KEY(video_id, fetched_at)) WITHOUT ROWID
keywords(id INTEGER PRIMARY KEY, keyword TEXT, platforms TEXT, region TEXT DEFAULT 'KR',
         priority INTEGER DEFAULT 2,  -- 1(높음)~3(낮음), Apify 예산 배분 순서
         results_per_run INTEGER DEFAULT 20, active INTEGER DEFAULT 1,
         last_run_at TEXT, created_at TEXT)
keyword_suggestions(term TEXT PRIMARY KEY, score REAL, sample_video_id TEXT,
                    status TEXT DEFAULT 'new', updated_at TEXT)   -- status: new | added | dismissed
jobs(
  id INTEGER PRIMARY KEY, type TEXT, payload TEXT,   -- payload: JSON
  status TEXT,                      -- 'queued' | 'leased' | 'done' | 'failed' | 'fallback'
  attempts INTEGER DEFAULT 0, lease_until TEXT, error TEXT,
  created_at TEXT, finished_at TEXT
)
runs(                               -- 모든 수집 실행 기록(유튜브, 수집기, Apify)
  id INTEGER PRIMARY KEY, source TEXT,   -- 'youtube' | 'collector' | 'apify'
  platform TEXT, kind TEXT, keyword_id INTEGER, job_id INTEGER,
  status TEXT,                      -- 'running' | 'succeeded' | 'failed' | 'skipped_budget' | 'cached'
  apify_run_id TEXT, items INTEGER, cost_usd REAL, yt_units INTEGER,
  error TEXT, created_at TEXT, finished_at TEXT
)
usage_daily(day TEXT PRIMARY KEY, yt_units INTEGER DEFAULT 0, d1_rows_written INTEGER DEFAULT 0,
            d1_rows_read INTEGER DEFAULT 0, ig_requests INTEGER DEFAULT 0,
            apify_usd REAL DEFAULT 0)
collector_status(id INTEGER PRIMARY KEY CHECK(id=1), last_heartbeat_at TEXT, version TEXT,
                 instagram_paused_until TEXT, tiktok_paused_until TEXT, last_error TEXT)
settings(key TEXT PRIMARY KEY, value TEXT)
```

**인덱스**: videos(platform, hot_score), videos(platform, published_at), videos(first_seen_at), videos(next_snapshot_at), videos(channel_id, published_at), channels(platform, pool_status, last_checked_at), jobs(status, created_at), runs(created_at).

**쓰기량 줄이기**
- 조회수가 바뀌지 않았으면 조회수 기록을 저장하지 않는다.
- 영상 행 업데이트와 조회수 기록 저장은 D1 batch로 묶는다.

## 8. 지표 계산

| 지표 | 계산식 | 비고 |
|---|---|---|
| 구독자 대비 배율 | views ÷ subscribers | 구독자 수가 없으면 비워 두고, 정렬할 때 맨 뒤로 보낸다 |
| 채널 평균 대비 배율 | views ÷ channel.median_views | 인스타·틱톡은 같은 계정 영상이 5개 이상 있을 때만 수집된 영상의 중앙값으로 계산한다 |
| 시간당 조회수 | views ÷ max(게시 후 경과 시간, 1시간) | |
| 24시간 증가량 | views − views_24h_ago | 기록이 저장될 때 약 24시간 전(±6시간) 기록에서 갱신한다. 없으면 비워 둔다 |
| 핫 점수(홈 화면용) | 시간당 조회수의 순위 백분위와 채널 평균 대비 배율의 순위 백분위의 평균 | 플랫폼별로, 최근 7일 영상만 대상으로 6시간마다 크론에서 SQL 윈도 함수(PERCENT_RANK)로 계산해 저장한다. 화면은 저장된 값만 읽는다 |

**키워드 제안 (하루 1회)**
1. 최근 7일 영상 중 채널 평균 대비 배율 상위 50개의 제목과 태그를 단어로 나눈다. 공백 기준이고, 2글자 미만과 불용어 목록은 뺀다.
2. 이 단어의 빈도를 전체 영상에서의 빈도와 비교해 점수를 매긴다.
3. 이미 등록된 키워드와 제외 처리된 단어는 뺀다. 한국어 형태소 분석은 v1에서 하지 않는다.

## 9. API (Worker)

**인증**
- 화면: 비밀번호로 로그인하면 서명된 쿠키를 받는다(HttpOnly, Secure, SameSite=Lax).
- n8n: `Authorization: Bearer API_TOKEN`.
- 수집기: `Authorization: Bearer COLLECTOR_TOKEN`(수집기 전용 경로만 쓸 수 있다).

| 메서드 | 경로 | 설명 |
|---|---|---|
| POST | /api/login, /api/logout | 로그인과 로그아웃 |
| GET | /api/overview | 홈 화면 데이터(상태 카드, 플랫폼별 상위 목록) |
| GET | /api/videos | 필터: platform, form(short\|long\|all), keyword_id, channel_id, q, date_field(published\|first_seen), from, to, max_subs, min_views. 정렬: hot, views, views_per_sub, channel_ratio, views_per_hour, growth_24h. limit(최대 100), offset, format=json\|csv |
| GET | /api/videos/:id | 상세 정보와 조회수 기록(그래프용) |
| GET/POST/PATCH | /api/channels | 채널 풀 목록과 필터. 추가는 URL이나 핸들로 한다. 제외와 복원도 여기서 한다 |
| GET/POST/PATCH/DELETE | /api/keywords | 감시 키워드 관리. 저장할 때 예상 유닛과 비용을 함께 돌려준다 |
| GET/PATCH | /api/suggestions | 키워드 제안 목록. 추가하거나 제외할 수 있다 |
| POST | /api/collect/estimate, /api/collect | 수동 "새로 수집"의 예상치와 실행 |
| GET | /api/runs, /api/runs/:id | 실행 기록과 상태 |
| GET | /api/status | 사용량(유튜브 유닛, D1 쓰기, Apify 금액), 수집기 상태, 대기 중인 작업 수 |
| GET/PUT | /api/settings | 설정 |
| POST | /api/collector/heartbeat, /api/collector/jobs/lease, /api/collector/results | 수집기 전용 |
| PUT | /api/collector/thumb/:videoId | 수집기 전용. 썸네일을 R2에 저장(최대 500KB) |
| GET | /thumb/:key | R2 썸네일 제공(캐시 헤더 포함) |

## 10. 저장 위치

| 데이터 | 위치 |
|---|---|
| 영상, 채널, 조회수 기록, 키워드, 작업, 실행 기록, 설정 | D1 |
| 인스타·틱톡 썸네일 | R2 `thumbs/{platform}/{videoId}.jpg` |
| 원본 수집 결과(필드를 줄인 JSON) | 수집기 결과만 R2 `raw/{YYYY-MM-DD}/{runId}.json.gz`(수집기가 압축). 30일 후 삭제(R2 수명 주기 규칙). Apify 원본은 저장하지 않는다 |
| 유튜브 썸네일 | 저장하지 않는다(원본 URL 사용) |
| 미니PC | 세션, 쿠키, `.env`, 임시 파일만. 수집 데이터는 남기지 않는다 |

## 11. 웹 대시보드

**공통**
- Worker가 제공하는 정적 HTML/CSS/JS다. 빌드 도구와 프레임워크 없이 만든다.
- 해시 라우팅(`#/home`, `#/videos` 등)을 쓴다.
- 데스크톱에서는 표, 폭 768px 미만에서는 카드 목록으로 보인다.
- 다크·라이트 모드는 시스템 설정을 따른다.
- 맨 위에 **상태 줄**이 항상 보인다: 수집기 온라인/오프라인, 오늘 유튜브 유닛, 오늘 D1 쓰기, 이번 달 Apify 사용액. 한도의 80%를 넘으면 주황, 100%면 빨강으로 표시한다.
- 그래프는 외부 라이브러리 없이 인라인 SVG로 그린다.

### 11.1 화면 구성

**① 홈: 오늘의 핫**
```
┌ 핫 영상 파인더  [홈][영상][채널 풀][키워드][수집 현황][설정] ──────────────┐
│ ● 수집기 온라인(2분 전) · YT 2,140/9,000 · D1 21k/80k · Apify $0.40/$5 │
├────────────────────────────────────────────────────────────────────┤
│ 플랫폼: [전체][유튜브][틱톡][인스타]   형태: [쇼츠][일반][전체]              │
│ ▶ 급상승 Top 10 (24시간 증가량)                                         │
│   [썸네일] 제목 · 채널(구독 1.2만) · +32만 · 시간당 1.4만 · ▁▂▅█ (그래프)    │
│ ▶ 아웃라이어 Top 10 (채널 평균 대비)                                      │
│ ▶ 새로 발견 Top 10 (최근 24시간, 시간당 조회수)                             │
└────────────────────────────────────────────────────────────────────┘
```

**② 영상 탐색**
```
│ [검색어____] 플랫폼[▣YT▣TT▣IG] 형태[전체▼] 키워드[전체▼]                   │
│ 기간[7일▼] 기준[게시일▼] 구독자 상한[10만▼] 최소 조회수[____]               │
│ 정렬[핫 점수▼]                                [새로 수집] [CSV]           │
│ 썸네일 | 제목·채널 | 플랫폼 | 조회수 | 구독자 | 구독자배율 | 채널배율 | 시간당 | 24h↑ | 게시 │
```
- [검색]은 저장된 데이터만 거른다(무료).
- [새로 수집]은 예상치를 먼저 보여 준다. 예: "유튜브 100유닛, 틱톡 20건(수집기 또는 Apify 약 $0.1)". 확인을 누르면 실행하고, "감시 키워드로 저장" 체크박스가 있다.
- 행을 누르면 **상세 패널**이 열린다: 큰 썸네일, 지표 전체, 조회수 기록 그래프, 채널 정보(구독자, 중앙값), [원본 열기], [채널 풀에 추가/제외].
- 페이지당 50개이고, [더 보기]로 이어서 본다.

**③ 채널 풀**
- 목록: 플랫폼, 채널명, 구독자, 중앙값, 출처(키워드/직접/급상승), 최근 확인 시각, 상태.
- 필터: 플랫폼, 상태, 출처.
- [URL로 추가], 체크해서 [제외]/[복원].
- 플랫폼별 "사용 중 개수/상한" 표시(예: 유튜브 214/300).

**④ 키워드**
- 키워드 목록: 플랫폼, 건수, 최근 실행, 켜기/끄기. 저장할 때 "하루 예상 유튜브 유닛, 예상 Apify 비용(폴백 시)"을 보여 준다.
- 아래쪽에 **추천 키워드**(제안 목록): 점수와 예시 영상이 함께 나오고, [추가]/[무시] 버튼이 있다.

**⑤ 수집 현황**
- 수집기 상태: 마지막 응답 시각, 버전, 인스타·틱톡 일시 정지 여부와 사유.
- 작업 대기열: 대기, 진행, 실패 개수.
- 최근 실행 기록: 출처(유튜브/수집기/Apify), 결과, 건수, 비용, 오류.
- 최근 30일 사용량 막대그래프: 유튜브 유닛, D1 쓰기, Apify 금액.

**⑥ 설정**
- 4장의 기본값 전부: 풀 상한, 주기, 키워드 건수, 예산, 지역, 쇼츠 기준 길이, 보관 기간, 인스타 하루 상한.
- 비밀번호 변경은 Wrangler 비밀값을 다시 등록해서 한다. 화면에서는 안내 문구만 보여 준다.

## 12. n8n 워크플로 (`n8n/` 폴더에 JSON 파일로 제공)
1. **매일 시트 내보내기**: 매일 09:00(KST) → `GET /api/videos?date_field=first_seen&from=24시간 전&sort=hot&limit=100` → Google Sheets에 행 추가(수집 날짜 열 포함).
2. **주간 Outline 리포트**: 매주 월요일 09:00 → 플랫폼별 핫 점수 상위 10개와 추천 키워드 → 마크다운 → Outline API `documents.create`(컬렉션 ID는 사용자가 설정).
- 구글 시트와 Outline 인증은 사용자가 n8n에서 연결한다. n8n은 같은 미니PC에서 돌기 때문에, 수집기 상태 알림 같은 기능을 나중에 추가하기 쉽다.

## 13. 보안
- Worker 비밀값: `YOUTUBE_API_KEY`, `APIFY_TOKEN`, `DASHBOARD_PASSWORD`, `SESSION_SECRET`, `API_TOKEN`, `COLLECTOR_TOKEN`.
- 토큰 세 가지(화면 세션, n8n, 수집기)는 서로 다른 경로에만 쓸 수 있다.
- 비밀번호와 토큰은 상수 시간 비교로 확인한다. 로그인은 5번 실패하면 10분 동안 막는다(D1에 기록).
- 수집기 결과는 크기, 필드, URL 도메인을 검사한 뒤 저장한다.

## 14. 테스트와 완료 기준
- **단위 테스트**: 지표 계산, 핫 점수, 예산·캐시·폴백 판단, D1 쓰기 한도 판단, 유튜브 응답 정규화, 수집기와 Apify 결과 정규화(고정 샘플 JSON), 키워드 제안 점수, 작업 lease 처리.
- **통합 테스트**: 로컬 D1(Miniflare)로 API의 필터와 정렬, 수집기 작업 흐름(가져가기 → 결과 → 저장), 인증 경로를 확인한다.
- **수집기 테스트**: 파이썬 단위 테스트(pytest)로 결과 변환과 작업 실행을 확인한다. 외부 호출은 가짜로 대신한다.
- **완료 기준**
  1. `npm test`와 `pytest`가 통과한다.
  2. `wrangler dev`로 대시보드 6개 화면이 가짜 데이터로 동작한다.
  3. 수집기 컨테이너가 로컬 Worker에 접속해 가짜 작업을 처리한다.
- 실제 API 키를 넣은 확인과 배포는 사용자 계정이 필요하므로 사용자가 한다. README에 단계별 가이드를 제공한다.
- **알려진 한계**: 실제 TikTokApi, Instaloader, Apify 액터의 출력 형식은 실제 실행 없이는 확인할 수 없다. 변환 함수는 문서와 공개 예시를 기준으로 만들고, 첫 실행 때 사용자와 함께 확인한다.

## 15. 사용자가 할 일 (배포 시)
1. Google Cloud에서 YouTube Data API v3 키를 발급한다.
2. Apify에 가입하고 토큰을 발급한다. 무료 크레딧을 확인하고 액터를 선택한다(README에 후보를 적어 둔다).
3. Cloudflare에서 `wrangler d1 create`, `wrangler r2 bucket create`를 실행하고, 비밀값을 등록한 뒤 `wrangler deploy`로 배포한다.
4. 미니PC에서 `collector/.env`를 작성한다(Worker 주소, 수집기 토큰, TikTok ms_token). 인스타 부계정으로 1회 로그인해 세션 파일을 만들고, `docker compose up -d`로 실행한다.
5. n8n에 워크플로 JSON을 가져오고, 시트와 Outline 인증을 연결한다.

## 16. 설계자 판단 사항 (필요하면 수정)
- 유튜브 쇼츠 판단 기준은 길이 180초 이하다. 설정에서 바꿀 수 있다.
- 인기 급상승 결과의 채널은 풀에 자동 추가하지 않는다.
- 조회수 기록 일정: 48시간까지 6시간마다, 7일까지 하루 1회.
- 인스타 보호 기본값: 요청 사이 20~40초, 하루 300회 상한.
- 수집기 폴링 간격은 2분, 오프라인 판단 기준은 30분.
- 채널 풀이 가득 차면 성과 점수가 낮은 자동 추가 채널을 교체한다(6.2.1). 키워드 검색 1회당 새 채널은 최대 5개.
- 인스타 요청 300회/일은 계정 150, 해시태그 50, 조회수 기록 100으로 나눈다. 인스타 조회수 기록은 상위 30개 영상만 하루 1회.
- Apify 예산이 모자라면 키워드 우선순위 순으로 쓰고, 다 쓰면 멈춘다.
- Worker에서는 압축을 하지 않고, 핫 점수는 미리 계산해 저장한다(무료 CPU 한도 대응).
- 대시보드는 프레임워크 없이 만든다(무료 플랜의 요청·용량 부담이 적고, 관리가 쉽다).
- 기본 Apify 액터는 구현할 때 결과당 과금 방식 중 단가가 낮고 최근 업데이트된 것으로 골라 README에 적는다.

## 17. v2 후보 기능
- 텔레그램 급상승 알림(n8n 활용)
- AI 분석: 상위 영상의 제목·썸네일 패턴 요약, 한국어 형태소 기반 키워드 제안
- 즐겨찾기와 메모, Outline에 개별 영상 저장
- Workers 유료 전환 후 풀 상한과 주기 늘리기
- gallery-dl을 대체 수집 도구로 추가
