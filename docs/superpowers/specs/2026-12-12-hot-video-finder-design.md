# 핫 영상 파인더 설계서

작성일: 2026-12-12 · 상태: 사용자 승인 대기

## 1. 요약

유튜브·인스타그램 릴스·틱톡에서 **지금 뜨는 영상**을 한 화면에서 찾는 개인용 웹 도구를 만든다.
- **Cloudflare Worker** 하나가 데이터 수집, 저장(D1), API 제공, 대시보드 화면을 모두 맡는다.
- 유튜브 데이터는 **YouTube Data API**(무료)에서, 인스타·틱톡 데이터는 **Apify 유료 스크래퍼**에서 가져온다.
- **월 예산 한도**를 두어 비용이 예상보다 커지지 않도록 막는다.
- **n8n**은 결과를 구글 시트로 내보내고 Outline에 주간 리포트를 만드는 일만 맡는다.

## 2. 목적과 배경

- 콘텐츠 기획을 위해 "조회수가 높은 영상", "구독자 대비 조회수가 비정상적으로 높은 영상(아웃라이어)", "특정 키워드·기간에 뜬 영상"을 빠르게 찾고 싶다.
- 기존 도구(vidIQ Outliers, 1of10 등)는 유료이고 유튜브 중심이다. 세 플랫폼을 함께 보고, 데이터를 내 시트와 노트에 쌓는 것이 목표다.
- 사용자는 **본인 한 명**이다.

## 3. 목표 / 비목표 / 실패 조건

**목표 (v1)**
1. 키워드 + 기간(24시간/7일/30일/직접 지정)으로 세 플랫폼의 영상을 검색하고 저장한다.
2. 여러 기준으로 정렬한다: 조회수, 구독자 대비 조회수 배율, 시간당 조회수, 최근 24시간 증가량, 채널 평균 대비 배율.
3. 감시 키워드를 등록하면 정기적으로 자동 수집한다.
4. 키워드 없이 유튜브 국가별 인기 급상승 목록(mostPopular)을 수집한다.
5. Apify 비용 안전장치를 둔다(실행당 상한, 월 예산, 24시간 캐시, 수동 실행 전 확인).
6. n8n으로 구글 시트에 매일 내보내고, Outline에 주간 리포트를 만든다.

**비목표 (v1에서 하지 않음)**
- 텔레그램 알림, AI 제목·썸네일 분석, 여러 사용자와 권한 관리 → v2 후보(12장)
- 영상 파일 다운로드(저작권·약관 문제)

**실패 조건 (기능이 돌아가도 실패로 본다)**
- 사용자가 모르는 사이 Apify 비용이 월 한도를 넘는 경우
- 사용자 개인 계정으로 로그인해 스크래핑하다가 계정이 정지되는 경우 → 로그인 기반 수집은 하지 않는다
- 유튜브 API 할당량을 다 써서 하루 종일 유튜브 수집이 멈추는 경우

## 4. 제약 사항 (조사로 확인한 사실)

| 대상 | 제약 | 대응 |
|---|---|---|
| YouTube Data API | 하루 10,000유닛. search.list는 1회 100유닛, videos.list·channels.list는 1회 1유닛(최대 50개 ID) | 유닛 사용량을 D1에 기록하고 하루 9,000유닛에서 검색을 중단한다 |
| TikTok 공식 API | Research API는 비영리 연구자 전용 | 사용하지 않는다. Apify로 대체 |
| Instagram 공식 API | 해시태그 검색은 7일에 30개, 릴스는 2027-02-16부터 포함 | 사용하지 않는다. Apify로 대체 |
| Apify | 액터(스크래퍼)마다 입력 형식, 출력 필드, 단가가 다르다. 제3자가 만든 액터는 중단될 수 있다 | 액터 ID를 설정값으로 두고, 액터마다 변환 함수(어댑터)를 만든다 |
| Cloudflare Workers | 요청 하나가 오래 실행될 수 없다 | Apify 실행은 비동기로 시작만 하고, 다음 크론 때 결과를 회수한다 |
| 인스타·틱톡 썸네일 URL | 시간이 지나면 만료된다 | R2에 복사해 두고 그 주소로 보여 준다 |
| n8n 서버 | 개발 환경에서 사용자의 n8n 서버에 접속할 수 있는지 확인하지 못했다 | 워크플로를 JSON 파일로 제공하고, 사용자가 직접 가져오기(import)한다 |

## 5. 접근 방식 (검토한 안)

**데이터 출처 (사용자가 선택: A)**
- **A. 유튜브는 공식 API, 인스타·틱톡은 Apify ← 선택**: 안정적이고 자동화할 수 있다. 사용량만큼 비용이 든다.
- B. 유튜브만 먼저: 무료지만 인스타·틱톡이 빠진다.
- C. 브라우저 에이전트(ego lite 등)로 수집: 맥 전용이고 불안정하며 계정 정지 위험이 있다. 수동 보조용으로만 남긴다.

**시스템 구조 (설계자 판단)**
- **Worker 중심 ← 선택**: 수집, 예산 관리, 데이터 저장을 Worker와 D1이 하고, n8n은 내보내기만 한다. 예산 한도 같은 상태 관리를 한곳에서 정확히 할 수 있다.
- n8n 중심: n8n이 수집해서 시트에 쌓는다. 처음 만들기는 빠르지만 예산 한도, 조회수 이력, 정렬 계산을 n8n과 시트로 하기 어렵고, 데이터가 많아지면 시트가 느려진다.

## 6. 시스템 구조

```
[크론 15분마다] ─┐
                 ├─> Cloudflare Worker ──> YouTube Data API
[대시보드 화면] ──┤        │            └─> Apify (TikTok/IG 액터, 비동기)
[n8n] ───────────┘        ├─ D1: 영상, 채널, 조회수 기록, 키워드, 실행 기록, 설정
                          └─ R2: 원본 수집 결과(JSON), 인스타·틱톡 썸네일
n8n ──(매일)──> 구글 시트
n8n ──(매주)──> Outline 문서
```

- 언어와 도구: TypeScript, Wrangler, Hono(라우팅), Vitest(테스트). 대시보드는 빌드 단계가 없는 정적 HTML/JS 한 장이다.
- Worker 하나에 `fetch`(API와 화면)와 `scheduled`(크론) 처리를 함께 둔다.

### 크론 작업 (15분마다 실행, 작업마다 실행 주기를 따로 판단)

| 작업 | 주기(기본값) | 내용 |
|---|---|---|
| 유튜브 키워드 수집 | 6시간 | 활성 키워드마다 search.list(order=viewCount, publishedAfter=7일 전) 실행 → videos.list, channels.list로 통계 보강 |
| 유튜브 인기 급상승 | 6시간 | videos.list chart=mostPopular, regionCode=KR(설정 가능) |
| 인스타·틱톡 키워드 수집 시작 | 24시간 | 예산 확인 → Apify 실행 시작 → search_runs에 기록 |
| Apify 결과 회수 | 매번 | 진행 중인 실행의 상태 확인 → 끝났으면 결과를 받아 저장하고 실제 비용 기록 |
| 조회수 재확인 | 유튜브 6시간, 인스타·틱톡 없음 | 최근 7일 안에 수집된 유튜브 영상만 videos.list로 다시 확인(50개당 1유닛). 인스타·틱톡은 비용 때문에 v1에서 재확인하지 않는다 |
| 정리 | 하루 1회 | 90일 지난 조회수 기록 삭제 |

## 7. 데이터 모델 (D1)

```sql
channels(
  id TEXT PRIMARY KEY,            -- "youtube:UCxxx", "tiktok:username"
  platform TEXT, external_id TEXT, name TEXT, url TEXT,
  subscribers INTEGER,            -- 모르면 NULL
  median_views INTEGER,           -- 채널 평균 대비 배율 계산용, 모르면 NULL
  updated_at TEXT
)
videos(
  id TEXT PRIMARY KEY,            -- "youtube:VIDEOID"
  platform TEXT, external_id TEXT, channel_id TEXT,
  title TEXT, url TEXT, thumbnail_url TEXT,
  published_at TEXT, duration_sec INTEGER,
  views INTEGER, likes INTEGER, comments INTEGER,
  first_seen_at TEXT, last_fetched_at TEXT
)
video_keywords(video_id TEXT, keyword_id INTEGER, PRIMARY KEY(video_id, keyword_id))
snapshots(video_id TEXT, fetched_at TEXT, views INTEGER, likes INTEGER, comments INTEGER)
keywords(
  id INTEGER PRIMARY KEY, keyword TEXT,
  platforms TEXT,                 -- "youtube,tiktok,instagram"
  region TEXT DEFAULT 'KR',
  results_per_run INTEGER DEFAULT 20,
  active INTEGER DEFAULT 1, created_at TEXT
)
search_runs(
  id INTEGER PRIMARY KEY, platform TEXT, keyword_id INTEGER, query TEXT,
  source TEXT,                    -- 'cron' | 'manual'
  status TEXT,                    -- 'running' | 'succeeded' | 'failed' | 'skipped_budget' | 'cached'
  apify_run_id TEXT, items INTEGER, cost_usd REAL,
  yt_units INTEGER, created_at TEXT, finished_at TEXT
)
settings(key TEXT PRIMARY KEY, value TEXT)
-- 기본값: monthly_budget_usd=5, default_results=20, apify_unit_price_per_1000_tiktok,
--        apify_unit_price_per_1000_instagram, yt_daily_unit_limit=9000, yt_region=KR,
--        yt_interval_hours=6, social_interval_hours=24
```

인덱스: videos(platform, published_at), videos(views), snapshots(video_id, fetched_at), search_runs(created_at).

## 8. 지표 계산

| 지표 | 계산식 | 비고 |
|---|---|---|
| 구독자 대비 배율 | views ÷ subscribers | 구독자 수를 모르면 표시하지 않음(정렬할 때 맨 뒤) |
| 시간당 조회수 | views ÷ max(게시 후 경과 시간, 1시간) | |
| 24시간 증가량 | 현재 조회수 − 약 24시간 전 기록 | 기록이 없으면 표시하지 않음. 유튜브만 해당 |
| 채널 평균 대비 배율 | views ÷ 채널 중앙값 조회수 | 유튜브: 채널 최근 업로드 20개의 중앙값(playlistItems + videos.list, 약 2유닛, 7일마다 갱신). 인스타·틱톡: 같은 작성자 영상이 3개 이상 저장돼 있을 때만 계산 |

- 계산은 조회할 때 SQL로 하고, 결과를 따로 저장하지 않는다.
- **구독자 수가 없을 수 있다**: 인스타 릴스 스크래퍼는 팔로워 수를 주지 않는 경우가 많다. 이때 배율은 비워 두고, 프로필을 추가로 조회하지는 않는다(추가 비용이 들기 때문).

## 9. Apify 연동과 비용 관리

**설정값 (Worker 환경변수)**: `APIFY_TOKEN`, `APIFY_TIKTOK_ACTOR`, `APIFY_INSTAGRAM_ACTOR`

**어댑터**: 플랫폼마다 `buildInput(keyword, limit)`과 `normalize(item) → Video, Channel`을 구현한다. 액터를 바꾸면 이 파일만 고친다.

**실행 흐름**
1. 예산 확인: 이번 달 cost_usd 합계 + 예상 비용(limit × 1건당 단가) > monthly_budget_usd 이면 실행하지 않고 `skipped_budget`으로 기록한다.
2. 캐시 확인: 같은 플랫폼·검색어로 24시간 안에 성공한 실행이 있으면 실행하지 않고 `cached`로 기록한 뒤, 저장된 결과를 보여 준다.
3. 실행: `POST /v2/acts/{actor}/runs?maxItems={limit}&maxTotalChargeUsd={예상비용×1.5, 최소 0.5}` → apify_run_id를 저장한다.
4. 회수: 다음 크론(또는 화면의 상태 조회 요청) 때 `GET /v2/actor-runs/{id}`로 상태를 확인한다. 성공했으면 결과(dataset items, 최대 limit건)를 받아 정규화해 저장하고, 원본 JSON은 R2에 보관한다.
5. 실제 비용: 실행 정보에 담긴 사용 금액(`usageTotalUsd` 필드로 예상, 구현 때 확인)을 기록한다. 값이 없으면 건수 × 단가로 추정한다.

**수동 검색**: 화면에서 인스타·틱톡을 포함해 검색하면 "예상 N건, 약 $X, 이번 달 사용 $Y / $Z"를 먼저 보여 주고, 확인을 눌러야 실행한다.

## 10. API (Worker)

인증 방식은 두 가지다. 화면은 비밀번호로 로그인하면 서명된 쿠키를 받는다(`DASHBOARD_PASSWORD`). n8n은 `Authorization: Bearer API_TOKEN`을 보낸다.

| 메서드 | 경로 | 설명 |
|---|---|---|
| POST | /api/login | 비밀번호 확인 후 쿠키 발급 |
| GET | /api/videos | 필터: platform, keyword_id, q, from, to, min_views. 정렬: views, views_per_sub, views_per_hour, growth_24h, channel_ratio. limit, offset, format=json\|csv |
| GET/POST/PATCH/DELETE | /api/keywords | 감시 키워드 관리 |
| POST | /api/search/estimate | 수동 검색 예상 비용 |
| POST | /api/search | 수동 검색 실행(유튜브는 바로 실행, 인스타·틱톡은 run id 반환) |
| GET | /api/runs/:id | 실행 상태(진행 중이면 회수를 시도) |
| GET | /api/status | 이번 달 Apify 사용액/한도, 오늘 유튜브 유닛 사용량, 최근 실행 목록 |
| GET/PUT | /api/settings | 설정 조회/변경 |
| GET | /thumb/:key | R2에 저장한 썸네일 제공 |

## 11. 화면 (대시보드)

```
┌ 핫 영상 파인더 ─────────────── Apify $1.20/$5 · YT 1,300/9,000 ┐
│ [검색어____] [▣YT ▣TT ▣IG] [기간: 7일▼] [정렬: 구독자 대비▼] [검색] │
├────────────────────────────────────────────────────────────┤
│ 썸네일 | 제목 · 채널 | 플랫폼 | 조회수 | 구독자 | 배율 | 시간당 | 24h↑ | 게시일 │
│ ...                                                         │
├────────────────────────────────────────────────────────────┤
│ 탭: [영상] [감시 키워드] [실행 기록] [설정]        [CSV 내보내기] │
└────────────────────────────────────────────────────────────┘
```

- 모바일에서도 볼 수 있도록 좁은 화면에서는 카드 형태로 바뀐다.
- 썸네일이나 제목을 누르면 원본 영상이 새 탭으로 열린다.

## 12. n8n 워크플로 (저장소 `n8n/` 폴더에 JSON 파일로 제공)

1. **매일 시트 내보내기**: 매일 09:00(KST) → GET /api/videos?from=24시간 전&sort=views_per_hour&limit=50 → Google Sheets에 행 추가(날짜 열 포함)
2. **주간 Outline 리포트**: 매주 월요일 09:00 → 플랫폼별 상위 10개 조회 → 마크다운 표로 변환 → Outline API `documents.create`(컬렉션 ID는 사용자가 설정)
- 구글 시트와 Outline 인증 정보는 사용자가 n8n에서 직접 연결한다.

## 13. 보안·비밀값

- Worker 비밀값: `YOUTUBE_API_KEY`, `APIFY_TOKEN`, `DASHBOARD_PASSWORD`, `API_TOKEN`, `SESSION_SECRET` (`wrangler secret put`으로 등록, 저장소에 넣지 않는다)
- 비밀번호 비교는 상수 시간 비교를 쓰고, 쿠키는 HttpOnly·Secure·SameSite=Lax로 만든다.

## 14. 테스트와 완료 기준

- 단위 테스트: 지표 계산, 예산·캐시 판단, 유튜브 응답 정규화, Apify 어댑터 정규화(샘플 JSON 고정 파일 사용)
- 통합 테스트: 로컬 D1(Miniflare)로 API 필터·정렬 확인
- 완료 기준: `npm test` 통과, `wrangler dev`로 대시보드가 열리고 외부 API를 흉내 낸 가짜(mock) 데이터로 검색·정렬·예산 차단이 동작함
- 실제 배포와 실제 API 키를 넣은 확인은 사용자 계정이 필요하므로 사용자가 한다(배포 가이드 README 제공).

## 15. 사용자가 할 일 (배포 시)

1. Google Cloud에서 YouTube Data API v3 키 발급
2. Apify 가입 → API 토큰 발급 → 결제 화면에서 무료 크레딧 확인 → 사용할 TikTok/Instagram 액터 선택(단가가 낮고 최근 업데이트된 것)
3. `wrangler d1 create`, `wrangler r2 bucket create`, 비밀값 등록, `wrangler deploy`
4. n8n에 워크플로 JSON 가져오기 → 시트/Outline 인증 연결

## 16. 설계자 판단 사항 (사용자 확인 필요 없음, 필요하면 수정)

- 유튜브 키워드 검색 범위는 기본 "최근 7일 게시"로 하고, 수동 검색에서는 기간을 바꿀 수 있다.
- 인스타·틱톡 조회수 재확인은 v1에서 하지 않는다(비용).
- 대시보드는 프레임워크 없이 정적 HTML/JS로 만든다.
- **검색 버튼은 저장된 데이터만 거른다(무료).** 새로 수집하는 것은 별도 [새로 수집] 버튼으로 하고, 이 버튼은 비용·유닛 예상치를 보여 준 뒤 확인을 받는다. 수동 수집할 때 "감시 키워드로 저장" 체크박스를 둔다(기본은 꺼짐).
- **기간 필터는 게시일 기준이다.** API에 `date_field=published|first_seen`를 두고, n8n 매일 내보내기는 `first_seen`(최근 24시간 동안 새로 발견한 영상)을 쓴다.
- **Apify 액터는 결과당 과금(pay-per-result)이나 이벤트당 과금(pay-per-event) 방식만 쓴다.** 대여형이나 컴퓨팅 사용량 과금 방식은 `maxTotalChargeUsd`로 상한을 막을 수 없기 때문이다.
- **유튜브 유닛 보호**: 활성 키워드 수 × 하루 실행 횟수 × 약 100유닛이 한도를 넘으면, 키워드 저장 화면에서 경고하고 크론은 오래된 순서로 돌다가 한도에서 멈춘다.
- 기본 액터는 구현할 때 Apify 스토어에서 골라 README에 적고, 어댑터는 그 액터의 실제 출력 형식에 맞춘다. 실제 출력은 Apify에 접속하지 않고는 확인할 수 없으므로, 공개 문서의 예시 출력 기준으로 만들고 사용자가 첫 실행 때 확인해야 한다.

## 17. v2 후보 기능

- 텔레그램 급상승 알림(24시간 증가량이 기준을 넘으면 알림)
- AI 분석: 상위 영상의 제목·썸네일 패턴 요약
- 즐겨찾기와 메모, Outline에 개별 영상 저장
- 인스타·틱톡 상위 영상 조회수 재확인(별도 예산 설정)
- ego lite를 이용한 수동 보조 수집(맥)
