# Render 무료 시연 배포

기준일: 2026-12-03. 사용자 선택: 무료 서버에서 시연과 외부 서비스 연결을 먼저 확인한다. **일반 계정·그룹·약속도 임시 데이터**이며 재시작·재배포 후 보존을 보장하지 않는다. 로컬 `.data/moa.db`를 업로드하거나 초기화하지 않는다.

## 배포 설정

저장소 루트의 [render.yaml](../../render.yaml)을 사용한다. GitHub 저장소는 `youn9hon9/seoultech-awp`이며 로컬 상위 학기 폴더가 아닌 TermProject 자체가 이 저장소의 루트다.

| 항목 | 값 |
|---|---|
| 서비스 | Web Service / Node |
| 서비스 이름 | `seoultech-awp` |
| 연결 브랜치 | `main` |
| Plan | Free |
| Region | Singapore |
| Root Directory | 비워 둠 |
| Node | [.node-version](../../.node-version)의 22.23.5 |
| Build | `npm ci --omit=dev` |
| Start | `npm start` |
| Health check | `/api/health` |
| 자동 배포 | 끔. 검증 후 Manual Deploy로 갱신 |
| `NODE_ENV` | `production` |
| `SESSION_SECRET` | Blueprint에서 무작위 생성. 최소 32자 |
| `DB_PATH` | `/tmp/moa/moa.db` — 임시 파일 |

`PORT`는 Render가 주는 값을 사용한다. 서버는 `0.0.0.0`으로 수신하며 프록시 HTTPS를 신뢰하고 Secure·HttpOnly·SameSite=Lax 세션 쿠키를 사용한다. 로컬 전용 `npm run demo`는 Render 시작 명령으로 사용하지 않는다.

## 최초 연결

1. 배포 브랜치는 `main`이다. 검증된 최신 앱과 배포 설정을 포함한다. 개발은 `dev`에서 진행하며 검증 후 main에 반영한다. 로컬 미커밋 변경은 Render가 읽지 못한다.
2. [Render Dashboard](https://dashboard.render.com/)에서 GitHub 계정을 연결하고 `seoultech-awp` 접근을 허용한다.
3. **New → Blueprint**에서 저장소와 `main` 브랜치를 선택한다. Blueprint 파일은 루트 `render.yaml`이며 서비스 연결 브랜치도 main으로 명시했다. 서비스가 하나이고 Plan이 **Free**, 별도 유료 DB·디스크가 없는지 확인한 뒤 배포한다.
4. 초기 배포가 Live가 되면 서비스 화면의 실제 `https://….onrender.com` 주소를 사용한다. 서비스명으로 주소를 추측하지 않는다.
5. 주소 뒤 `/api/health`에서 `{"status":"ok"}`를 확인하고 아래 실제 배포 점검을 수행한다.

Blueprint 대신 프로젝트 안에서 **Add New → Web Service**를 사용해도 된다. 저장소와 `main`을 선택하고 위 표를 입력한다. `SESSION_SECRET`은 Render의 비밀값 생성 기능 또는 로컬 암호학적 난수로 만든 32자 이상 값을 입력한다. `.env` 전체를 붙여 넣거나 Google 키를 아직 등록할 필요는 없다. 브랜치 운영·커밋 범위는 [Git 운영](Git.md)을 따른다.

## 서비스 이름·주소 전환

Blueprint 서비스 이름은 `seoultech-awp`로 지정한다. 기존 `moa-preview`가 있는 환경에서는 새 이름의 서비스 생성 여부를 Blueprint 동기화 내역에서 확인한다. 목표 주소는 `https://seoultech-awp.onrender.com`이며 실제 할당 주소는 Render 서비스 화면에서 확인한다. 이름 충돌 등으로 접미사가 붙으면 실제 주소를 사용한다.

기존 Blueprint의 자동 동기화가 켜져 있으면 main의 render.yaml 변경으로 동기화가 실행될 수 있다. 꺼져 있으면 Blueprint에서 Manual Sync를 실행한다. 서비스의 Auto-Deploy Off와 Blueprint의 Auto Sync는 서로 다른 설정이다.

새 서비스는 일반 계정 DB가 비어 있는 상태에서 시작한다. 기존 서비스는 이 파일에서 제거되어도 자동 삭제되지 않는다. 새 주소의 health·로그인·데모를 확인한 뒤 기존 서비스를 정리한다. Google OAuth의 승인된 JavaScript 원본에는 확인한 새 HTTPS 주소를 등록하며 localhost 원본은 유지한다.

## 실제 배포 후 확인

- 일반 창에서 회원가입 → 로그인 → 그룹 생성 → 새로고침 → 로그아웃 후 비공개 접근 차단.
- 시크릿 창에서 ‘데모 둘러보기’ → 데모 사용자과 5개 시연 그룹 확인 → 새로고침 유지 → 체험 종료.
- 일반 계정의 새 그룹이 데모에 나타나지 않고, 데모 수정이 일반 계정에 반영되지 않는지 확인.
- 약속 초대 링크와 QR에 실제 HTTPS 배포 주소가 사용되는지 확인.
- 모바일에서 시간 응답·현황판·장소 확정의 기본 흐름 확인.

로컬의 production 모의 검사는 [render-deployment.test.js](../../tests/render-deployment.test.js)로 실행한다. 실제 `server.js` 진입점, 정적 파일과 QR 라이브러리, 프록시 HTTPS 세션, CSRF 차단, 일반 계정과 데모 격리를 임시 DB에서 확인한다. `npm test`에 포함되지만 Render 자체의 빌드·도메인·TLS 동작까지 입증하는 검사는 아니다.

## 운영 범위와 외부 연결

- 무료 서버는 15분간 요청이 없으면 중지될 수 있고 다음 접속 때 기동 대기가 발생한다. 시연 전에 주소를 열어 준비 상태를 확인한다.
- 서버 파일시스템은 영속 저장소가 아니다. 계정·그룹·약속·초대 링크는 재시작·재배포 후 사라질 수 있다. 브라우저 새로고침과 서버 재시작은 다르다.
- 일반 로그인 세션과 방문자별 데모는 메모리에 있다. 서버 재시작 시 로그인과 진행 중 체험도 끝난다. MemoryStore 관련 production 경고는 현재 제한을 나타낸다.
- 자동 배포를 끈 이유는 코드 푸시마다 시연 데이터를 예고 없이 잃지 않게 하기 위해서다. 갱신할 때 대상 브랜치·커밋을 확인하고 Manual Deploy를 실행한다.
- Google 로그인은 배포 주소를 OAuth 클라이언트의 승인된 JavaScript 원본에 추가하고 `GOOGLE_OAUTH_CLIENT_ID`를 Render 환경변수에 설정한다. 버튼 연결 코드까지 배포해야 화면에 표시된다. Save only로 저장한 환경변수는 다음 배포부터 적용된다.
- Google 로그인 버튼은 GIS 팝업·JavaScript 콜백 방식이다. 리디렉션 URI와 클라이언트 보안 비밀번호는 이 단계에서 필요 없다. Calendar 접근 권한도 요청하지 않는다.
- 배포 후 로그인·회원가입 화면의 Google 버튼 → 실제 계정 선택 → 내 그룹 진입 → 새로고침 유지 → 로그아웃을 확인한다. 같은 이메일의 기존 이메일 계정은 병합하지 않으므로 해당 계정은 기존 방식으로 로그인한다. 로컬 자동 검사는 SDK·토큰 검증을 모의 처리하며 실계정 인증 완료를 대신하지 않는다.
- Calendar 리디렉션 URI는 실제 인증 경로를 구현한 뒤 등록한다. Places·Gemini의 API 활성화·키·비용 설정은 별도 작업이다. 지도 임베드를 쓰려면 서버용 Maps 키와 별도로 웹사이트·Maps Embed API 제한을 건 `GOOGLE_MAPS_EMBED_API_KEY`를 설정한다.
- 지속적인 계정 데이터 보존이 필요하면 유료 영속 디스크 또는 외부 DB로 전환한다. 무료 배포에서 저장된 데이터가 나중에 자동 복구되는 것은 아니다.

공식 근거: [웹 서비스](https://render.com/docs/web-services), [무료 서비스 제한](https://render.com/docs/free), [영속 디스크](https://render.com/docs/disks), [Node 버전 지정](https://render.com/docs/node-version), [Blueprint 설정](https://render.com/docs/blueprint-spec).

## 장소 선정 도우미 연결

로컬 `.env`와 Render 서비스 Environment에 아래 값을 설정한다. 키는 Git이나 프런트엔드에 넣지 않는다.

| 환경변수 | 설정 |
|---|---|
| `GOOGLE_MAPS_API_KEY` | Places API (New)와 Routes API를 활성화한 서버용 키. 필요한 API로 제한한다. |
| `GOOGLE_MAPS_BROWSER_API_KEY` | 웹사이트 제한을 설정한 Maps JavaScript API 전용 공개 키. 로컬은 `http://localhost:4173/*`. |
| `GOOGLE_MAP_ID` | 선택. Advanced Markers 지도 ID, 개발 기본값 `DEMO_MAP_ID`. |
| `GEMINI_API_KEY` | Google AI Studio의 검색 grounding 사용 가능한 키. |
| `GEMINI_MODEL` | 선택. 기본 `gemini-3.5-flash-lite`. |

사용량·결제 설정은 각 콘솔에서 확인한다. 핀을 선택하는 지도에는 브라우저 키와 Maps JavaScript API가 필요하다. 서버 키를 브라우저 키로 재사용하지 않는다. 서버 키에 브라우저 도메인 제한만 설정하면 서버 호출이 실패할 수 있다.

배포 후 일반 계정으로 시간 확정 → 도우미 시작 → 대표 지점 → 지역 비교 → 웹검색·출처 → 장소 반영·확정을 확인한다. 데모도 설정된 키로 실제 지도·검색을 사용할 수 있다. 키가 없는 오프라인 예시 모드와 실제 연결 검증은 구분한다. 자동 검사는 임시 DB·모의 외부 응답을 사용하며 실서비스 검증 결과는 QA 기록에서 따로 관리한다.


실제 출발 주소는 서버 메모리에만 보관하며 주소의 영속 DB 저장은 제공하지 않는다. 재배포·재시작 때 미완료 조율의 주소를 다시 입력해야 한다. 현재 변경은 로컬 검증용이다. 사용자 요청에 따라 공개 배포는 이 작업에 포함하지 않는다. 장소 프리셋·영속 주소 저장은 향후 보안·동의 정책을 정한 뒤 검토한다.
