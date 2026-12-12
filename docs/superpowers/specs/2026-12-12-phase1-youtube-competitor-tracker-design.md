# 1단계 설계서: 유튜브 경쟁 채널 감시

작성일: 2026-12-12 · 상태: 사용자 승인 대기
상위 문서: `2026-12-12-hot-video-finder-design.md` (전체 그림, 3단계까지 포함)

## 1. 목적

여행 쇼츠와 쇼핑 쇼츠를 만들기 위해 **경쟁 채널의 새 영상 중 평소보다 잘 되는 영상(아웃라이어)과 급상승 영상**을 매일 빠르게 확인한다. 이 결과는 2단계에서 "왜 떴나" 분석(레퍼런스 카드)의 대상이 된다.

## 2. 단계 구성 (사용자 결정)

| 단계 | 내용 | 상태 |
|---|---|---|
| 0단계 | 경쟁 채널 목록 작성, TikTok Creative Center·네이버 데이터랩 수동 활용 | 사용자 |
| **1단계** | **유튜브 경쟁 채널 감시 + 대시보드 (이 문서)** | 구현 대상 |
| 2단계 | 아웃라이어 자동 분석(yt-dlp + Whisper + AI) → Outline 레퍼런스 카드 | 별도 설계 |
| 3단계 | 인스타·틱톡 수집기 + Apify 폴백 (상위 문서 6.3~6.4장) | 1~2단계가 쓸모 있으면 |

## 3. 범위

**포함**
- 유튜브만 수집한다(공식 API, 무료).
- 채널은 **직접 등록**한다. 그룹은 `여행`, `쇼핑`이고, 그룹은 설정에서 추가할 수 있다.
- **씨앗 키워드 검색**은 보조 기능이다. 검색 결과의 채널은 풀에 바로 넣지 않고 **후보 목록**에 올린다. 사용자가 승인해야 풀에 들어간다. 분야가 좁아서 자동 추가보다 정확하기 때문이다.
- 지표: 구독자 대비 배율, 채널 평균 대비 배율, 시간당 조회수, 24시간 증가량, 핫 점수(상위 문서 8장과 같음).
- 쇼츠/일반/전체 필터(길이 180초 이하를 쇼츠로 판단).
- 웹 대시보드 4개 화면 + 상태 줄. **로그인 없이 바로 접속**한다. 로그인 기능은 만들되 `AUTH_ENABLED=false`로 꺼 둔다.
- n8n 연동: Worker가 매일 요약을 n8n 웹훅으로 보내고, n8n은 구글 시트에 기록한다. 워크플로는 n8n API로 자동 등록한다.
- **저장소 두 곳**: R2에는 원본과 매일 내보내기 파일, D1에는 검색·정렬용 목록(4.1).
- **`npm run setup` 한 번으로 D1·R2 생성부터 배포, n8n 등록까지** 끝낸다(12장).
- Cloudflare 무료 플랜.

**제외 (2·3단계로 미룸)**
- 인스타·틱톡, 미니PC 수집기, Apify
- 채널 풀 자동 교체, 키워드 자동 제안
- Outline 주간 리포트(2단계 레퍼런스 카드와 함께 설계)

## 4. 구조

```
[브라우저 대시보드] ─(로그인 없음)─┐
[n8n (미니PC)] ─API토큰──────────┼─> Cloudflare Worker (Hono, TypeScript) ──> YouTube Data API
[크론 15분마다] ─────────────────┘        ├ R2: 원본 응답, 매일 내보내기
                                         └ D1: 검색·정렬용 목록
Worker ──(매일 웹훅)──> n8n ──> 구글 시트
```

### 4.1 저장 원칙 (사용자 요청: 자료 수집은 R2에)
- **R2 = 원본 보관소(정본)**: 유튜브 API 응답을 실행마다 그대로 저장한다. 지표 계산 방식을 바꾸면 R2 원본으로 다시 계산할 수 있다(`npm run rebuild`). 2단계 AI 분석의 재료로도 쓴다.
  - `raw/youtube/{YYYY-MM-DD}/{runId}-{kind}.json` (kind: playlistItems, videos, channels, search)
  - `exports/{YYYY-MM-DD}.json`, `exports/{YYYY-MM-DD}.csv`: 매일 00:30 KST에 최근 7일 영상과 지표를 내보낸다. D1 없이도 자료를 볼 수 있고, n8n S3 노드로도 읽을 수 있다.
  - 보관: raw는 180일(R2 수명 주기 규칙), exports는 계속 보관.
- **D1 = 검색용 목록**: 대시보드의 필터와 정렬에 필요한 값만 둔다. R2만으로는 검색·정렬이 안 되고, 조회수 기록처럼 계속 쌓는 데이터에 맞지 않기 때문이다.
- 예상 용량: R2 월 100MB 안팎(무료 10GB 안).

## 5. 크론 작업

| 작업 | 주기 | 내용 | 예상 유닛/일 |
|---|---|---|---|
| 채널 새 영상 확인 | 3시간 | 활성 채널마다 업로드 재생목록(playlistItems) 최신 10개 → 새 영상 저장 | 채널 60개 × 8회 ≈ 480 |
| 통계 보강 | 매번 | 새 영상과 기록 대상 영상을 videos.list로 50개씩(조회수, 길이, 태그, 게시일) | 약 50 |
| 채널 정보 | 하루 1회 | channels.list로 구독자 수, 이름, 썸네일 | 약 2 |
| 채널 중앙값 | 7일 | 채널 최근 20개 영상의 조회수 중앙값 | 약 120 |
| 씨앗 키워드 검색 | 하루 1회 | 키워드마다 search.list(order=viewCount, type=video, videoDuration=short, publishedAfter=7일 전, regionCode=KR, maxResults=25) → 풀 밖 채널을 후보에 올림 | 키워드 5개 × 100 = 500 |
| 핫 점수 계산 | 6시간 | 최근 7일 영상 대상, SQL PERCENT_RANK | 0 |
| 정리 | 하루 1회 | 90일 지난 조회수 기록 삭제 | 0 |

- 조회수 기록 일정: 게시 후 48시간까지 3시간마다, 7일까지 하루 1회, 이후 중단.
- 하루 예상은 약 1,200유닛(한도 10,000)이다. 채널 300개까지 늘려도 약 3,000유닛이다.
- 처음 등록한 채널은 최근 10개 영상을 바로 가져와서, 첫날부터 비교 데이터가 생긴다.

## 6. 데이터 모델 (D1)

상위 문서 7장에서 1단계에 필요한 것만 가져오고, 아래를 바꾼다.

```sql
channels(
  id TEXT PRIMARY KEY,              -- "youtube:UCxxx"
  platform TEXT DEFAULT 'youtube', external_id TEXT, handle TEXT, name TEXT, url TEXT,
  thumbnail_url TEXT, subscribers INTEGER, median_views INTEGER,
  group_name TEXT,                  -- '여행' | '쇼핑' | 사용자 추가 그룹
  pool_status TEXT,                 -- 'active' | 'paused' | 'candidate' | 'dismissed'
  uploads_playlist_id TEXT,         -- "UU..." (channels.list contentDetails에서 받음)
  candidate_keyword_id INTEGER, candidate_video_id TEXT,  -- 후보가 된 이유
  memo TEXT, last_checked_at TEXT, created_at TEXT, updated_at TEXT
)
videos(... 상위 문서와 같음, platform='youtube' ...)
snapshots(... 상위 문서와 같음 ...)
keywords(id, keyword, group_name, active, last_run_at, created_at)
groups(name TEXT PRIMARY KEY, sort_order INTEGER)   -- 기본: 여행, 쇼핑
runs(id, kind, status, items, yt_units, error, created_at, finished_at)
usage_daily(day, yt_units, d1_rows_written, d1_rows_read)
settings(key, value)
```

## 7. 채널 등록

- 대시보드에 URL을 여러 줄로 붙여넣고 그룹을 선택한다.
- 지원하는 URL 형식: `youtube.com/@핸들`, `youtube.com/channel/UC...`, 그리고 영상 URL(영상의 채널을 등록).
- 핸들은 channels.list `forHandle`, 영상은 videos.list로 채널 ID를 찾는다(각 1유닛). `/c/이름`, `/user/이름` 같은 옛 형식은 `forUsername`으로 시도하고, 실패하면 "찾을 수 없음"으로 표시한다.
- 결과는 줄마다 보여 준다: 등록됨 / 이미 있음 / 찾을 수 없음.

## 8. 대시보드 (4개 화면 + 상태 줄)

공통 사항: 정적 HTML/JS, 프레임워크 없음, 해시 라우팅, 모바일에서는 카드 형태. 1단계는 로그인 없음(`AUTH_ENABLED=false`).
상태 줄: 오늘 유튜브 유닛 / 9,000, 오늘 D1 쓰기, 마지막 수집 시각과 성공 여부, n8n 웹훅 마지막 전송 결과.

**① 홈**
```
│ 그룹: [전체][여행][쇼핑]   형태: [쇼츠][일반][전체]                    │
│ ▶ 아웃라이어 Top 10 (최근 7일, 채널 평균 대비)                          │
│   [썸네일] 제목 · 채널(구독 3.2만) · 조회 45만 · 평균의 12.4배 · ▁▂▅█   │
│ ▶ 급상승 Top 10 (24시간 증가량)                                        │
│ ▶ 새 영상 Top 10 (최근 48시간, 시간당 조회수)                            │
```

**② 영상**
- 필터: 그룹, 채널, 형태, 기간(게시일 기준 24시간/7일/30일), 최소 조회수, 검색어(제목).
- 정렬: 핫 점수, 채널 평균 대비, 구독자 대비, 시간당 조회수, 24시간 증가량, 조회수, 최신.
- 행을 누르면 상세 패널: 썸네일, 지표, 조회수 기록 그래프, 태그, [유튜브에서 열기], [CSV].
- 2단계 연결 자리로 [분석 요청] 버튼 자리만 비워 둔다(1단계에서는 표시하지 않음).

**③ 채널**
- 탭: [감시 중] [일시 정지] [후보].
- 목록: 썸네일, 이름, 그룹, 구독자, 중앙값, 최근 30일 최고 배율, 마지막 확인, 메모.
- 위쪽에 [URL로 추가](여러 줄, 그룹 선택).
- 후보 탭: 후보가 된 이유(키워드, 해당 영상)와 [승인(그룹 선택)] / [무시] 버튼.

**④ 설정**
- 씨앗 키워드 관리(키워드, 그룹, 켜기/끄기, 하루 예상 유닛 표시).
- 그룹 관리.
- 숫자 설정: 확인 주기, 쇼츠 기준 길이, 지역, 하루 유닛 상한, 보관 기간.

## 9. API

상위 문서 9장에서 1단계에 필요한 것만 둔다.
- `/api/login`, `/api/logout`
- `/api/overview`
- `/api/videos`, `/api/videos/:id`
- `/api/channels`(GET/POST 여러 URL/PATCH: 그룹, 상태, 메모)
- `/api/keywords`, `/api/groups`
- `/api/status`
- `/api/settings`

인증
- 화면: `AUTH_ENABLED=false`이면 확인하지 않는다. `true`이면 비밀번호와 쿠키로 확인한다(나중에 켬).
- n8n: Bearer `API_TOKEN`을 항상 확인한다.
- **위험과 대응**: 로그인이 꺼져 있으면 주소를 아는 누구나 채널 등록과 검색 실행을 할 수 있어서, 유튜브 유닛이 소모될 수 있다. 그래서 하루 유닛 상한(10장)을 지키고, README에 Cloudflare Access로 접속을 막는 방법을 적는다.

추가 경로
- `GET /api/exports/:date`: R2 내보내기 파일 제공
- `POST /api/admin/rebuild`: R2 원본으로 D1을 다시 계산(API_TOKEN 필요)

## 10. 보호 장치

- 유튜브 유닛: 호출할 때마다 `usage_daily`에 더하고, 9,000을 넘으면 그날 수집을 멈춘다(씨앗 검색부터 멈춤).
- D1 쓰기: 8만 행을 넘으면 조회수 기록을 건너뛴다. 조회수가 바뀌지 않았으면 기록을 저장하지 않는다.
- 한 번의 크론 실행에서 처리하는 양을 제한한다: 채널 최대 30개, videos.list 최대 10회. 남은 것은 다음 실행에서 이어서 한다.
- 로그인은 5번 실패하면 10분 동안 막는다.

## 11. 테스트와 완료 기준

- **단위 테스트**: URL 파싱, 지표 계산, 조회수 기록 일정 판단, 유닛·쓰기 한도 판단, 유튜브 응답 정규화.
- **통합 테스트**: 로컬 D1로 채널 등록 → 크론 실행(유튜브 응답은 가짜) → 영상, 기록, 지표 → API 필터와 정렬.
- **완료 기준**: `npm test` 통과. `wrangler dev`로 4개 화면이 가짜 데이터로 동작함. README에 배포 가이드가 있음.
- 실제 API 키를 넣은 확인과 배포는 사용자가 한다. 이 개발 환경에서는 사용자의 Cloudflare 계정과 YouTube 키에 접근할 수 없다.

## 12. 설치와 사용자가 할 일

**`npm run setup` (사용자 PC에서 1회 실행)**
1. `.env`를 읽고, 필수 값이 비어 있으면 어떤 값이 필요한지 알려 주고 멈춘다.
2. D1(`hot-video-db`)과 R2(`hot-video-data`)가 없으면 만든다. 이미 있으면 그대로 쓴다(다시 실행해도 안전).
3. 만든 ID를 `wrangler.toml`에 기록한다.
4. D1 테이블을 만들고(마이그레이션), R2 수명 주기 규칙을 설정한다.
5. `.env`의 비밀값을 Cloudflare 비밀값으로 등록하고, 로컬 실행용 `.dev.vars`도 만든다.
6. `wrangler deploy`로 배포하고, 대시보드 주소를 출력한다.
7. `N8N_API_KEY`가 있으면 n8n 워크플로를 n8n API로 등록한다. 그다음 n8n에서 구글 시트 인증만 연결하면 된다. 키가 없으면 이 단계를 건너뛰고, 직접 가져오기(import)하는 방법을 안내한다.

**사용자가 할 일**
1. 경쟁 채널 URL을 여행·쇼핑 그룹별로 모은다(0단계).
2. `.env`에 값을 채운다: `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`(권한: Workers, D1, R2 편집), `YOUTUBE_API_KEY`, `API_TOKEN`, `N8N_BASE_URL`, `N8N_API_KEY`.
3. `npm install && npm run setup`을 실행한다.
4. n8n에서 구글 시트 인증을 연결하고 워크플로를 켠다.

## 13. 설계자 판단 사항

- 후보 채널은 자동 추가하지 않고 승인을 받는다(좁은 분야에 맞추기 위해).
- 씨앗 검색은 조회수순(order=viewCount), 최근 7일, 짧은 영상(4분 미만) 조건으로 한다. 목적이 "이 분야에서 최근 잘 된 채널 찾기"이기 때문이다.
- 확인 주기는 3시간이다(채널 수가 적어서 상위 문서의 6시간보다 촘촘하게).
- 로그인은 꺼 둔다(사용자 요청). 나중에 `AUTH_ENABLED=true`로 켠다.
- R2는 원본과 내보내기, D1은 검색용으로 나눈다(사용자의 "R2에 수집" 요청을 반영하되, 검색·정렬은 D1으로).
- n8n은 Worker가 보내는 웹훅을 받는 방식으로 연동한다. n8n이 Worker를 조회하는 API도 함께 제공한다.
