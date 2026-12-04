# seoultech-awp

[English](README.md) | **한국어**

서울과학기술대학교 고급웹프로그래밍 텀프로젝트

**전화번호나 메신저 ID 공유 없이 공간을 만들고 초대 URL로 참여자를 모아, 각자의 시간표를 바탕으로 가능한 시간과 만날 장소를 정하도록 돕는 웹 애플리케이션입니다.**

[시연 사이트 — Render 배포](https://seoultech-awp.onrender.com/)

## 1. 제작자와 기여

개인 프로젝트로, [youn9hon9](https://github.com/youn9hon9)가 기획·요구사항 결정, 구현 결과 검토, 외부 서비스 설정과 배포를 담당했습니다.

코드 작성·수정에는 ChatGPT·Codex를 활용했습니다. 문서화·QA·Figma 연동에 관한 설명은 [출처와 AI 활용](#10-출처와-ai-활용)에 정리했습니다.

## 2. 주요 기능

| 기능 | 현재 구현 |
|---|---|
| 계정 | 이메일 회원가입·로그인, Google 로그인, 로그아웃, 비밀번호 변경, 회원 탈퇴 |
| 그룹 | 그룹 생성·편집·삭제, 그룹별 여러 약속, 참여자·예정된 약속·공통 바로가기 확인 |
| 초대와 권한 | 그룹·약속 초대 URL 및 QR, 방장 양도, 탈퇴·강퇴·재가입 제한 해제. 약속 참여자는 반드시 해당 그룹 멤버여야 함 |
| 시간표 프리셋 지원 | 바쁜 일정을 주간 시간표에 등록. 일정명·요일·시작/종료 시간 필수, 장소 선택. 약속 응답에 적용해도 원본 일정은 바뀌지 않음 |
| 시간 조율 | 30분 단위 가능 시간 입력, 데스크톱 클릭·드래그와 모바일 날짜별 입력, 시간대별 가능·불가·미응답 참여자 확인, 방장이 현황판에서 시간 선택·확정 |
| 장소 조율 | 장소 직접 입력 또는 검색·지도 핀 선택. 출발 주소 입력은 선택 기능인 **AI 장소 추천 도우미**를 사용할 때만 필요 |
| AI 장소 추천 도우미 | 참여자 출발 주소를 임시로 받아 대중교통 이동 시간·환승을 비교하고, Gemini 웹검색으로 공간 후보를 실제 Places 장소와 연결해 영업시간·평점·평가 수·관련 리뷰 및 근거 링크 제시 |
| URL 바로가기 | 그룹·약속별로 Notion·Meet·GitHub·Google Drive 등 임의의 HTTPS URL을 제목과 함께 등록하고, 서비스 아이콘이 표시된 바로가기로 열기 |
| 사용 환경 | 한국어·영어 전환, 모바일 반응형, 방문자별 독립된 임시 데모 |

핵심 흐름은 **그룹 가입 → 약속 참여 → 시간 조율 → 장소 조율 → 확정**입니다. 외부인은 그룹 가입에 동의해야 약속에 참여할 수 있습니다. 약속 불참은 그룹 탈퇴와 별개이며 확정 시간·장소를 유지합니다. 최종 확정 후 새 인원과 조율하려면 새 약속을 만듭니다.

## 3. 기술 구성

| 영역 | 사용 기술과 역할 |
|---|---|
| 프런트엔드 | HTML·CSS·JavaScript, hash 기반 화면 전환, `fetch` API. 별도 프레임워크·번들 빌드 없음 |
| 서버 | Node.js 22 이상, Express 4 |
| DB | SQLite, `better-sqlite3`, 외래 키·CHECK·복합 키·트랜잭션·트리거 |
| 인증 | `bcryptjs` 비용 계수 12, `express-session`, Google Identity Services와 서버 ID 토큰 검증 |
| 장소·교통 | Google Maps JavaScript API, Places API (New), Routes API |
| AI | Gemini API와 Google Search grounding. 서버에서 호출 |
| QR | `qrcode-generator` |
| 검증·배포 | Node.js 내장 테스트 러너, Playwright, GitHub Actions, Render |

서버가 세션·권한을 검사한 뒤 DB와 외부 API에 접근합니다. 구조와 설계는 [05 기술 설계](docs/project/05_기술설계.md)에 정리했습니다.

## 4. 설치와 실행

### 4.1 로컬 실행

Node.js **22 이상**이 필요합니다. 확인에 사용한 버전은 **22.23.5**이며 [.node-version](.node-version)에도 지정되어 있습니다.

```bash
git clone https://github.com/youn9hon9/seoultech-awp.git
cd seoultech-awp
node --version
npm install
cp .env.example .env
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

마지막 명령으로 생성한 값을 `.env`의 `SESSION_SECRET=` 뒤에 넣습니다. 이미 `.env`가 있다면 덮어쓰지 말고 필요한 항목만 편집합니다. 실제 `.env`와 API 키는 Git에 올리지 않습니다.

```dotenv
SESSION_SECRET=앞에서_생성한_무작위_값으로_교체
PORT=3000
```

```bash
npm start
```

[http://localhost:3000](http://localhost:3000)을 엽니다. `SESSION_SECRET`은 최소 32자여야 하며, 부족하면 서버가 시작하지 않습니다. 별도 프런트엔드 빌드나 DB 생성 명령은 필요 없습니다. 시작할 때 스키마를 적용하고 기본 DB `.data/moa.db`를 만듭니다. 종료는 `Ctrl+C`입니다.

외부 API 키 없이도 **이메일 가입·로그인, 그룹·약속 CRUD, 시간표, 시간 응답·확정, 장소 직접 입력, 바로가기, 초대·QR**을 사용할 수 있습니다.

### 4.2 데모 실행

```bash
npm run demo
```

[http://localhost:4173](http://localhost:4173)에서 **데모 둘러보기**를 선택합니다. 이 명령은 로컬 실행용 세션 비밀값을 자동 생성합니다. 포트를 바꾸려면 `PORT=4174 npm run demo`처럼 실행 환경에 지정합니다.

데모에는 시간 조율·장소 추천·확정·일반 참여자·빈 그룹을 확인할 예시가 있습니다. 방문자별로 데이터가 분리되고 새로고침 시 유지되며, 체험 종료·30분 미사용·최대 2시간 경과 시 정리됩니다. 일반 계정 데이터에는 영향을 주지 않습니다.

외부 키가 없으면 예시 장소를, 키가 있으면 실제 API를 사용합니다. 예시 인물은 가상이며 출발지는 공개 시설 주소입니다. [데모 데이터 안내](data/demo/README.md)

### 4.3 환경변수와 외부 연결

| 변수 | 필수 여부 | 용도·기본값 |
|---|---|---|
| `SESSION_SECRET` | 일반 실행 필수 | 32자 이상의 무작위 세션 비밀값 |
| `PORT` | 선택 | `npm start` 기본 `3000`, 로컬 데모 기본 `4173` |
| `DB_PATH` | 선택 | 일반 계정 SQLite 파일. 기본 `.data/moa.db` |
| `GOOGLE_OAUTH_CLIENT_ID` | Google 로그인 시 | 웹 OAuth 클라이언트 ID. 현재 접속 주소를 승인된 JavaScript 원본에 등록 |
| `GOOGLE_MAPS_API_KEY` | 실제 장소·교통 검색 시 | 서버용 키. Places API (New)·Routes API 사용 |
| `GOOGLE_MAPS_BROWSER_API_KEY` | 지도 핀 표시·선택 시 | Maps JavaScript API 전용 브라우저 키. 웹사이트·API 제한 필요 |
| `GOOGLE_MAP_ID` | 선택 | 지도 ID. 개발 기본값 `DEMO_MAP_ID` |
| `GEMINI_API_KEY` | 실제 AI 추천 시 | Google Search grounding을 사용할 수 있는 서버용 Gemini 키 |
| `GEMINI_MODEL` | 선택 | 코드 기본값 `gemini-3.5-flash-lite`. 계정에서 사용 가능한 모델 확인 필요 |

Google 로그인은 ID 토큰을 검증하는 방식이며 Calendar 권한을 요청하지 않습니다. 현재 구현에는 OAuth 클라이언트 비밀값이나 콜백 URL 환경변수가 필요하지 않습니다.

지도 브라우저 키의 허용 사이트에는 실행 주소에 맞춰 `http://localhost:3000/*`, `http://localhost:4173/*`, 배포 도메인을 등록합니다. 서버 키를 브라우저 키로 재사용하지 않습니다. 값을 바꾼 뒤에는 서버를 다시 시작합니다. API 활성화·할당량·결제 설정은 각 제공자 콘솔에서 별도로 확인해야 합니다.

### 4.4 GitHub Codespaces와 Render

Codespaces에서도 위 설치·환경변수 설정을 수행합니다. HTTPS 전달 주소의 세션 쿠키를 위해 기존 프록시 설정을 켜서 실행합니다.

```bash
RENDER=true npm start
```

VS Code의 **Ports → 3000 → Open in Browser**로 엽니다. 일반 로컬 HTTP 실행에는 `RENDER=true`를 사용하지 않습니다. 새 Codespace의 전체 실행 검증은 아직 필요합니다.

Render 설정은 [render.yaml](render.yaml)과 [배포 안내](docs/deployment/Render.md)를 참고하세요.

## 5. API

기준 파일: [server.js](server.js), [인증 라우트](routes/auth.js), [그룹·약속 라우트](routes/moa.js), [장소 도우미 라우트](routes/place-helper.js).

### 공통 규칙

- 그룹은 `projects`, 약속은 `meetings`에 대응합니다. 인증은 `connect.sid` 세션 쿠키를 사용하며 멤버·방장·본인 권한을 서버에서 검사합니다.
- JSON 요청은 `Content-Type: application/json`, 변경 요청은 `X-Moa-Request: 1` 헤더가 필요합니다. 로그인·가입·데모 시작에도 적용됩니다.
- 오류 응답은 `message`와 필요한 경우 `field`, `code`를 포함합니다.
- 날짜는 `YYYY-MM-DD`, 시간은 **KST(UTC+09:00)** 기준 자정부터의 분입니다. 예: `540` = 09:00.

### 5.1 인증·계정·데모

| 메서드 | 경로 | 인증·권한 | 목적 |
|---|---|---|---|
| GET | `/api/health` | 불필요 | 서버 상태 확인 |
| POST | `/api/register` | 불필요 | 이름·이메일·비밀번호로 가입 |
| POST | `/api/login` | 불필요 | 이메일 로그인·세션 재생성 |
| POST | `/api/login/google` | 불필요, Google ID 토큰 필요 | Google 토큰 검증·로그인 |
| POST | `/api/logout` | 불필요 | 현재 세션 파기, 데모라면 체험 종료 |
| GET | `/api/me` | 로그인 | 현재 사용자 조회 |
| GET | `/api/account` | 본인 | 계정 유형과 소유 그룹·약속 조회 |
| PATCH | `/api/account/password` | 본인, 이메일 계정 | 현재 비밀번호 확인 후 변경 |
| DELETE | `/api/account` | 본인, 재인증 | 회원 탈퇴. 소유 그룹·약속 정리가 선행되어야 함 |
| POST | `/api/demo/start` | 불필요 | 방문자별 데모 시작·기존 체험 재사용. 일반 계정 로그인 중이면 `409` |

### 5.2 그룹·약속·확정

| 메서드 | 경로 | 인증·권한 | 목적 |
|---|---|---|---|
| GET | `/api/workspace` | 로그인 | 참여 중인 그룹·약속 목록 |
| POST | `/api/projects` | 로그인 | 그룹 생성, 생성자를 방장·멤버로 등록 |
| GET | `/api/projects/:id` | 그룹 멤버 | 그룹 상세·멤버·약속·바로가기 조회 |
| PATCH | `/api/projects/:id` | 그룹 방장 | 그룹 이름·설명 수정 |
| DELETE | `/api/projects/:id` | 그룹 방장 | `confirm_name` 확인 후 그룹과 하위 데이터 삭제 |
| POST | `/api/projects/:id/meetings` | 그룹 멤버 | 약속 생성, 그룹 내 참여자 선택 |
| POST | `/api/meetings/:id/join` | 그룹 멤버 | 시간 조율 중인 약속 참여. 제외된 사용자는 차단 |
| GET | `/api/meetings/:id` | 약속 멤버 | 약속 상세·참여자·시간 현황·확정 정보 조회 |
| PATCH | `/api/meetings/:id` | 약속 방장 | 이름·후보 날짜·시간 수정. 기존 응답 초기화가 필요하면 확인 |
| DELETE | `/api/meetings/:id` | 약속 방장 | `confirm_name` 확인 후 약속 삭제 |
| POST | `/api/meetings/:id/confirm-time` | 약속 방장 | 현황판에서 선택한 날짜·시작·종료 시간 확정 |
| POST | `/api/meetings/:id/confirm-place` | 약속 방장 | 시간 확정 후 장소 확정 |
| PATCH | `/api/meetings/:id/confirmation` | 약속 방장 | 확정된 시간·장소 함께 수정 |
| POST | `/api/meetings/:id/reopen` | 약속 방장, 최종 확정 이력 없음 | `reset_decisions` 확인 후 시간 재조율. 최종 확정 후에는 새 약속 생성 |
| PUT | `/api/meetings/:id/attendance` | 약속 멤버 본인, 시간 확정 후 | 최신 `time_revision`과 boolean `attending`으로 불참·취소. 확정값·멤버십 유지 |

### 5.3 초대·멤버 관리

| 메서드 | 경로 | 인증·권한 | 목적 |
|---|---|---|---|
| GET | `/api/invites/:token/summary` | 불필요, 유효 토큰 | 로그인 전 초대 대상 이름·범위·마감 여부만 공개 |
| GET | `/api/invite-options` | 해당 그룹·약속 멤버 | `scope`, `id`로 공유 가능한 초대 범위 조회 |
| POST | `/api/invites` | 해당 멤버, 재발급은 방장 | 초대 링크 생성·공유·재발급 |
| GET | `/api/invites/:token` | 로그인, 유효 토큰 | 가입 전 초대 미리보기 |
| POST | `/api/invites/join` | 로그인, 유효 토큰 | 초대 수락. 외부인의 약속 초대는 `confirm_group_join` 확인 |
| POST | `/api/projects/:id/transfer-host` | 그룹 방장 | 현재 멤버에게 방장 양도 |
| POST | `/api/meetings/:id/transfer-host` | 약속 방장 | 현재 참여자에게 방장 양도 |
| POST | `/api/projects/:id/leave` | 방장 외 그룹 멤버 | 그룹 및 소속 약속 탈퇴 |
| POST | `/api/meetings/:id/leave` | 방장 외 약속 멤버 | 약속 탈퇴 |
| DELETE | `/api/projects/:id/members/:userId` | 그룹 방장 | 멤버 강퇴·재가입 제한 |
| DELETE | `/api/meetings/:id/members/:userId` | 약속 방장 | 참여자 강퇴·재참여 제한 |
| POST | `/api/projects/:id/members/:userId/restore` | 그룹 방장 | 재가입 제한 해제. 자동 가입은 하지 않음 |
| POST | `/api/meetings/:id/members/:userId/restore` | 약속 방장 | 재참여 제한 해제. 자동 참여는 하지 않음 |

### 5.4 바로가기·시간표·시간 응답

| 메서드 | 경로 | 인증·권한 | 목적 |
|---|---|---|---|
| POST | `/api/shortcuts` | 해당 그룹·약속 멤버 | `scope`, `scope_id`, 제목·HTTPS URL로 등록 |
| PATCH | `/api/shortcuts/:id` | 해당 그룹·약속 방장 | 바로가기 수정 |
| DELETE | `/api/shortcuts/:id` | 해당 그룹·약속 방장 | 바로가기 삭제 |
| GET | `/api/presets` | 본인 | 본인 시간표와 일정 목록 조회 |
| POST | `/api/presets` | 본인 | 시간표 생성 |
| PATCH | `/api/presets/:id` | 본인 소유 | 저장된 시간표의 연도·학기 메타데이터 변경 |
| DELETE | `/api/presets/:id` | 본인 소유 | 시간표와 일정 삭제 |
| POST | `/api/presets/:id/entries` | 본인 소유 | 바쁜 일정 추가 |
| PATCH | `/api/entries/:id` | 본인 소유 | 일정명·요일·시간·장소 수정 |
| DELETE | `/api/entries/:id` | 본인 소유 | 일정 삭제 |
| POST | `/api/meetings/:id/draft` | 약속 멤버, 시간 조율 중 | 본인 시간표를 적용한 응답 초안 계산. 아직 제출하지 않음 |
| PUT | `/api/meetings/:id/response` | 약속 멤버, 시간 조율 중 | 가능 시간 또는 가능 시간 없음 제출·수정 |
| PUT | `/api/meetings/:id/origin` | 약속 멤버, 시간 확정 후 | **이전 방식 호환 API:** 시·도/시·군·구를 `departure_regions`에 저장. 현재 주소 입력 화면은 아래 도우미 API 사용 |

화면의 “내 시간표”는 현재 사용할 주간 시간표를 보여줍니다. API·DB에는 이전 학기별 프리셋 구조가 남아 있어, 저장 구조와 화면의 선택 범위가 다릅니다.

### 5.5 지도·AI 장소 추천 도우미

| 메서드 | 경로 | 인증·권한 | 목적 |
|---|---|---|---|
| GET | `/api/meetings/:id/places` | 약속 멤버, 시간 확정 후 | `q`로 실제 장소 검색 |
| POST | `/api/meetings/:id/place-details` | 약속 멤버, 시간 확정 후 | 지도에서 선택한 Place ID의 장소 정보 조회 |
| GET | `/api/meetings/:id/place-helper` | 약속 멤버 | 도우미 상태·본인 출발지·집계·추천 결과 조회 |
| POST | `/api/meetings/:id/place-helper` | 약속 방장, 장소 조율 중 | 도우미 시작 |
| DELETE | `/api/meetings/:id/place-helper` | 약속 방장, 장소 조율 중 | 도우미 종료·임시 주소와 결과 정리 |
| POST | `/api/meetings/:id/place-helper/points` | 약속 멤버, 도우미 활성 | 출발 주소 검색·선택용 임시 토큰 발급 |
| PUT | `/api/meetings/:id/place-helper/origin` | 약속 멤버, 도우미 활성 | 본인 출발 주소를 서버 메모리에 임시 보관 |
| DELETE | `/api/meetings/:id/place-helper/origin` | 약속 멤버, 도우미 활성 | 본인 출발 주소 철회 |
| POST | `/api/meetings/:id/place-helper/regions` | 약속 방장, 전원 출발지 입력 | 후보 지역까지의 대중교통 이동 비교 |
| POST | `/api/meetings/:id/place-helper/regions/custom` | 약속 방장, 도우미 활성 | 원하는 서울 역·지역을 검색해 이동 비교 후보 추가 |
| POST | `/api/meetings/:id/place-helper/spaces` | 약속 방장, 도우미 활성 | Gemini 검색 후보를 Places에 연결하고 영업시간·평점·평가 수·관련 리뷰 근거로 추천 |
| GET | `/api/meetings/:id/place-helper/attribution` | 약속 멤버, 도우미 활성 | 검색 제공자 표시용 HTML. JSON 예외이며 CSP sandbox로 앱과 분리 |

## 6. DB 스키마

실제 정의는 [schema.sql](schema.sql), 시작 시 적용은 [database.js](database.js)·[마이그레이션](lib/migrate.js)에 있습니다. 현재 스키마 버전은 **8**, 애플리케이션 테이블은 **19개**입니다. SQLite 내부 테이블은 제외합니다.

### 6.1 관계

```mermaid
erDiagram
    users ||--o{ projects : owns
    users ||--o{ project_members : joins
    projects ||--o{ project_members : has
    projects ||--o{ project_exclusions : excludes
    users ||--o{ project_exclusions : excluded
    projects ||--o{ meetings : contains
    users ||--o{ meetings : hosts
    meetings ||--o{ meeting_members : has
    users ||--o{ meeting_members : joins
    meetings ||--o{ meeting_exclusions : excludes
    users ||--o{ meeting_exclusions : excluded
    projects o|--o| invites : group_scope
    meetings o|--o| invites : meeting_scope
    projects o|--o{ shortcuts : group_scope
    meetings o|--o{ shortcuts : meeting_scope
    users ||--o{ presets : owns
    presets ||--o{ schedule_entries : contains
    meeting_members ||--o| meeting_absences : attendance
    meeting_members ||--o| responses : submits
    responses ||--o{ availability_slots : contains
    meeting_members ||--o| departure_regions : legacy_origin
    meetings ||--o{ meeting_events : records
    meetings ||--o| place_helpers : enables
    place_helpers ||--o{ helper_origins : submission_flags
    meeting_members ||--o| helper_origins : submits
    place_helpers ||--o| helper_results : legacy_cache
```

`invites`와 `shortcuts`는 그룹 또는 약속 **한쪽에만** 속합니다. ERD의 두 선택 관계를 DB의 XOR CHECK로 제한합니다. `meeting_members`는 부모 그룹의 멤버십도 가져야 하며, 이 조건은 트리거로 검사합니다.

### 6.2 테이블별 컬럼

표기: `I` = SQLite `INTEGER`, `T` = `TEXT`, `?` = NULL 허용. `PK` = 기본 키, `UQ` = UNIQUE. 별도 `?`가 없는 데이터 컬럼은 필수이며, 기본값이 있는 컬럼은 생략할 수 있습니다. `id`는 정수 PK이고 `users.id`만 `AUTOINCREMENT`를 명시합니다.

| 테이블 | 컬럼·자료형 | 주요 관계·제약 조건·기본값 |
|---|---|---|
| `users` | `id I PK`, `name T`, `email T UQ`, `password_hash T`, `google_sub T? UQ`, `created_at T` | 이메일 중복 금지. Google 계정도 무작위 값의 bcrypt 해시를 저장. `created_at` 기본 현재 UTC 시각 |
| `projects` | `id I PK`, `owner_id I`, `name T`, `description T`, `invite_generation I`, `created_at T` | `owner_id → users.id`; 이름 공백 제거 후 1~80자. 설명 기본 `''`, 발급 세대 기본 0·범위 0~6, 생성 시각 기본 현재 UTC |
| `project_members` | `project_id I`, `user_id I` | 복합 PK `(project_id,user_id)`; 그룹·사용자 FK. 그룹 삭제 시 CASCADE |
| `meetings` | `id I PK`, `project_id I`, `host_id I`, `name T`, `start_date T`, `end_date T`, `day_start I`, `day_end I`, `status T`, `confirmed_date T?`, `confirmed_start I?`, `confirmed_end I?`, `time_revision I`, `participants_locked I`, `place_name T`, `place_region T`, `place_description T`, `place_url T`, `place_is_example I`, `place_is_area I`, `invite_generation I`, `created_at T`, `expires_at I` | 그룹 FK는 CASCADE, 방장 FK는 `users`. 상태·날짜·시간·장소 CHECK 적용. `place_is_area`는 지역만 확정했는지 표시하는 0/1 값(기본 0), `participants_locked`는 최종 확정 후 인원 고정 0/1 값(기본 0). 장소 문자열 기본 `''`, 예시 여부·시간 버전·초대 세대 기본 0, 생성 시각 기본 현재 UTC |
| `meeting_absences` | `meeting_id I`, `user_id I`, `created_at T` | 두 ID 복합 PK 및 `meeting_members` 복합 FK CASCADE. 불참 상태, 시각 기본 현재 UTC. 도우미 입력을 제거하고 추천 버전 갱신 |
| `meeting_members` | `meeting_id I`, `user_id I` | 복합 PK `(meeting_id,user_id)`; 약속·사용자 FK. 약속 삭제 시 CASCADE, 부모 그룹 소속 검사 |
| `project_exclusions` | `project_id I`, `user_id I` | 복합 PK. 그룹·사용자 FK, 그룹 삭제 시 CASCADE. 강퇴 후 재가입 제한 |
| `meeting_exclusions` | `meeting_id I`, `user_id I` | 복합 PK. 약속·사용자 FK, 약속 삭제 시 CASCADE. 강퇴 후 재참여 제한 |
| `invites` | `id I PK`, `token_hash T UQ`, `share_token T?`, `project_id I? UQ`, `meeting_id I? UQ`, `expires_at I` | 두 범위 FK 중 정확히 하나만 지정. 각각 CASCADE·UNIQUE이므로 범위당 현재 초대 1개. 조회용 해시와 재공유용 토큰 보관 |
| `shortcuts` | `id I PK`, `project_id I?`, `meeting_id I?`, `kind T`, `title T`, `url T`, `description T` | 두 범위 중 하나, 각각 CASCADE. 제목 1~80자. `kind`는 URL 호스트명이며 서비스 4종 제한 없음. `kind`·설명 기본 `''`; HTTPS 검증은 서버에서 수행 |
| `presets` | `id I PK`, `user_id I`, `academic_year I`, `semester T` | 사용자 FK; `(user_id,academic_year,semester)` UNIQUE. 연도 2000~2100, 학기 `1/summer/2/winter` |
| `schedule_entries` | `id I PK`, `preset_id I`, `title T`, `weekday I`, `start_min I`, `end_min I`, `place T` | 시간표 FK CASCADE. 제목 1~80자, 요일 0~6, 시작 0~1439·종료 1~1440·시작보다 뒤. 장소 기본 `''`. API에서 추가로 30분 단위 검사 |
| `responses` | `meeting_id I`, `user_id I`, `submitted_at T` | 복합 PK. `(meeting_id,user_id) → meeting_members` CASCADE. 제출 시각 기본 현재 UTC. 행이 없으면 미응답 |
| `availability_slots` | `meeting_id I`, `user_id I`, `date T`, `minute I` | 네 컬럼 복합 PK. `(meeting_id,user_id) → responses` CASCADE. 분 값 0~1410·30의 배수. 응답은 있고 슬롯이 없으면 가능 시간 없음 |
| `departure_regions` | `meeting_id I`, `user_id I`, `province T`, `district T`, `time_revision I` | 복합 PK `(meeting_id,user_id)`, 약속 멤버 복합 FK CASCADE. **이전 지역 입력 API의 저장 구조** |
| `meeting_events` | `id I PK`, `meeting_id I`, `code T`, `created_at T` | 약속 FK CASCADE. 진행 기록 코드와 생성 시각, 시각 기본 현재 UTC. 채팅 메시지 테이블이 아님 |
| `place_helpers` | `meeting_id I PK`, `generation T`, `revision I`, `started_at I` | 약속 FK CASCADE. 약속당 도우미 1개, `revision` 기본 1 |
| `helper_origins` | `meeting_id I`, `user_id I`, `province T`, `district T`, `point_json T`, `updated_at I` | 복합 PK. 도우미 FK와 약속 멤버 복합 FK 모두 CASCADE. 현재는 **입력 여부·시각만** 기록하고 지역은 `''`, `point_json`은 `'{}'`로 저장 |
| `helper_results` | `meeting_id I PK`, `revision I`, `payload_json T`, `expires_at I` | 도우미 FK CASCADE. **이전 캐시 호환 테이블**이며 현재 추천 결과는 메모리에 보관. 시작 시 기존 행 삭제 |

### 6.3 상태와 보존 정책

- 약속 상태는 `collecting`(시간 조율) → `origins`(장소 조율) → `confirmed`(확정)입니다.
- 약속은 확정 종료 7일 후 삭제합니다. 시간이 미확정이면 후보 종료일 24:00 KST의 7일 후 삭제합니다.
- 외래 키·복합 키·CHECK·트리거로 소속과 데이터 무결성을 검사합니다. 상세 조건은 [schema.sql](schema.sql)과 [05 기술 설계](docs/project/05_기술설계.md)를 참고하세요.

### 6.4 출발 주소와 임시 데이터

**과제 시연용 구현이므로 개인 주소의 장기 보관 체계와 운영 보안을 보장할 수 없어**, AI 도우미의 출발 주소·좌표는 SQLite에 저장하지 않고 메모리에서 최대 2시간만 사용합니다. 장소 확정·도우미 종료·만료 시 삭제하며, 최종 만남 장소는 별도로 저장합니다.

개별 주소는 다른 참여자에게 공개하지 않습니다. Google에는 지도·교통 조회에 필요한 정보를, Gemini에는 집계된 이동 정보와 공개 장소 정보를 전달합니다. 앱의 삭제 정책이 외부 제공자의 보관 정책까지 통제하지는 않습니다.

실제 서비스에서는 저장 동의와 보안·보관·삭제 정책을 갖춘 뒤 **출발지 프리셋**을 검토할 수 있습니다. 현재는 미구현입니다.

## 7. 보안 구현과 테스트

매개변수 SQL, bcrypt, 세션·소유권 검사, CSRF 방어, 로그인 요청 제한, 사용자 문자열의 `textContent`·`value` 처리를 적용했습니다.

### 7.1 과제 필수 보안 테스트

`npm install` 후 프로젝트 루트에서 각각 실행합니다. 스크립트가 **임시 DB와 임의 로컬 포트**를 사용하므로 앱 서버를 미리 켤 필요가 없고, 일반 계정 DB를 수정하지 않습니다.

| 실행 명령 | 확인 내용 | 2026-12-04 실행 결과 |
|---|---|---|
| `npm run test:invalid-login` | 없는 이메일·틀린 비밀번호 모두 401과 동일 메시지, 중복 이메일 409 | 1개 통과, 실패 0 |
| `npm run test:ownership` | B가 A의 비공개 레코드를 조회·수정·삭제하지 못함 | 1개 통과, 실패 0 |
| `npm run test:logout` | 로그아웃 이전 쿠키를 재사용하면 401 | 1개 통과, 실패 0 |

확인 환경은 Linux·Node.js 22.23.5이며 테스트는 [tests/moa.test.js](tests/moa.test.js)에 있습니다. 전체 서버 검사는 `npm test`, 추가 브라우저 검사 명령과 결과는 [package.json](package.json)·[08 QA](docs/project/08_QA.md)를 참고하세요.

## 8. 알려진 한계

- **시연 환경:** 단일 서버의 SQLite·메모리 세션을 사용합니다. 무료 Render 환경에서는 재시작·재배포 후 데이터가 사라질 수 있습니다.
- **외부 API:** 설정·요금·할당량·지원 지역에 따라 결과가 제한됩니다. 장소의 실제 영업·좌석·예약 가능을 보장하지 않습니다.
- **추천 범위:** 최대 3개 환승역 후보를 비교하며 모든 지역의 최적해를 구하지는 않습니다. 출발지 최대 20개·100일 이내 미래 약속을 지원하고 참여자의 주소 입력이 필요합니다.
- **미지원:** 사용자 지정 역할별 권한, 이메일 인증·분실 비밀번호 재설정, Google Calendar 가져오기. 자체 계정과 Google 계정의 자동 병합도 지원하지 않습니다.
- **검증 범위:** 새 Codespaces 환경, 모든 기기·브라우저와 동시 접속 부하는 검증하지 않았습니다.

## 9. 관련 문서

[기능 명세](docs/project/03_기능명세.md) · [기술 설계](docs/project/05_기술설계.md) · [QA](docs/project/08_QA.md) · [과제 평가](docs/project/09_최종본_평가.md) · [전체 문서 안내](docs/README.md)

## 10. 출처와 AI 활용

### 수업 내용의 적용

수업에서 다룬 Express·bcrypt·세션 기반 인증과 소유권 검사 개념을 적용했습니다.

### AI 도구·외부 자료

- **ChatGPT·Codex:** 문서화 초안 작성, 기술적 결함 발견을 위한 QA 서브 에이전트 운용, Figma와 앱 사이의 연동에 활용했습니다.
- **Gemini:** 개발 보조 도구 표기와 별개로, 앱 안에서 집계된 이동 정보와 공개 장소 검색 근거를 이용하는 추천 기능에 사용합니다.
- **Google 공식 문서:** [Google 로그인 토큰 검증](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token), [지도 API 키](https://developers.google.com/maps/documentation/javascript/get-api-key), [Places 검색](https://developers.google.com/maps/documentation/places/web-service/text-search), [대중교통 경로](https://developers.google.com/maps/documentation/routes/transit-route), [Gemini 검색 grounding](https://ai.google.dev/gemini-api/docs/google-search).
- **UI 참고:** [Mobbin의 Claude Web 화면](https://mobbin.com/explore/screens/2a9582ac-c6b3-42fb-814f-9b04a52d4424), [UI Prompt Library](https://uipromptlibrary.com/), [NN/g 시각 디자인 원칙](https://media.nngroup.com/media/articles/attachments/Principles_Visual_Design-A4.pdf). 탐색·정보 계층·화면 구성에 참고했습니다.
- **아이콘·폰트:** Google Material Symbols([라이선스](public/images/material/LICENSE)), Noto Sans KR([OFL](public/fonts/OFL.txt)). 서비스 아이콘 출처는 [아이콘 안내](public/images/services/README.md)에 있습니다.
- **오픈소스 패키지:** 사용 목록·버전은 [package.json](package.json)과 [package-lock.json](package-lock.json), QR 구현은 [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator)를 사용합니다. 각 라이브러리와 자산의 라이선스는 해당 원저작자의 조건을 따릅니다.
