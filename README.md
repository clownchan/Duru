# Duru (두루)

한 사람이 계속 쓰는 한국어 Windows 데스크톱 개인 비서입니다. 오늘·월간 캘린더·식단·운동·게임 소식 화면으로 일정과 할 일, 기념일, 식사 영양·체중·컨디션, 운동, 관심 게임 공지를 챙기고, 기본 비서 두루가 오늘 화면에서 표정과 짧은 대사로 다음 행동을 제안합니다. 모든 데이터는 이 PC에만 저장되고 클라우드 계정을 쓰지 않습니다. 외부 AI는 사용자가 켠 경우에만 **공개 게임 공지 요약**에 씁니다.

## 설치와 실행 (사용자)

1. `Duru-Setup-0.2.1.exe`를 실행합니다. 관리자 권한 없이 `%LOCALAPPDATA%\Programs\Duru`에 설치되고 시작 메뉴·바탕 화면 바로 가기가 생깁니다.
   - 코드 서명이 없어서 Windows SmartScreen이 "알 수 없는 게시자"로 경고할 수 있습니다. `추가 정보 → 실행`을 누르면 됩니다.
   - 설치 없이 쓰려면 `Duru-0.2.1-win-x64-portable.zip`을 풀고 `Duru.exe`를 실행합니다.
2. 처음 실행하면 첫 설정(브리핑 시각, 현재 체중, 운동 프로필)을 묻습니다. 모두 나중에 설정에서 바꿀 수 있습니다.
   - 0.1.0을 쓰던 PC에는 그대로 덮어 설치하면 됩니다. 처음 실행할 때 기존 DB를 `backups\pre-migrate-v1-날짜.sqlite`로 보관한 뒤 새 형식으로 올립니다.
3. **자동 업데이트(0.2.1부터)**: 설치본은 켜져 있는 동안 [GitHub Releases](https://github.com/clownchan/Duru/releases)에서 새 버전을 확인하고(시작 15초 뒤, 이후 6시간마다) 알아서 받은 뒤 "지금 재시작"을 묻습니다. "나중에"를 고르면 두루를 종료할 때 설치됩니다. 설치 직전 DB를 `backups\pre-update-*.sqlite`로 보관하고, 데이터 폴더는 건드리지 않습니다. `설정 → 업데이트`에서 상태 확인과 수동 확인을 할 수 있습니다. 포터블(zip) 버전은 새 버전 알림과 다운로드 페이지만 엽니다.
4. 창을 닫으면 트레이로 내려가 알림을 계속 챙깁니다. 완전히 끄려면 트레이 아이콘 메뉴의 `종료`를 누릅니다.

제거는 `설정 → 앱 → Duru 제거` 또는 시작 메뉴의 `Duru 제거`로 합니다. 사용자 데이터(`%APPDATA%\Duru`)는 지우지 않습니다.

### 단축키

| 키 | 동작 |
|---|---|
| `Alt+1`~`Alt+7` | 오늘·캘린더·식단·운동·게임 소식·기록·설정 |
| `Ctrl+N` | 일정 추가 (어느 화면에서나) |
| `Ctrl+Shift+M` | 음식 추가(식품 검색) |
| 달력에서 방향키 / PageUp·PageDown / Home | 날짜 이동 / 달 이동 / 오늘 |
| 달력에서 선택한 날 `Enter` | 그 날짜로 일정 추가 |
| `Esc` | 대화상자 닫기 |
| `Enter` | 폼 저장 |

## 새 버전 배포(자동 업데이트)

1. `package.json`의 `version`을 올리고 `npm run pack:win`으로 빌드합니다. `release/`에 설치 파일, 포터블 zip, `latest.yml`이 생깁니다.
2. GitHub에 `v<버전>` 태그로 Release를 만들고 `Duru-Setup-<버전>.exe`, `latest.yml`, 포터블 zip을 올립니다. 정식(Pre-release 아님) Release여야 앱이 찾습니다.

## 개발

```bash
npm install
npm test              # 도메인·저장·수집 회귀 테스트 (vitest)
npm run typecheck
npm run dev           # 빌드 후 Electron 실행
npm run pack:win      # Windows 설치본·포터블 zip (release/)
xvfb-run -a node scripts/e2e.mjs <스크린샷 폴더>   # 실제 Electron 창으로 주요 흐름 검증 (Linux)
```

Windows에서 `npm run pack:win`을 돌리려면 `makensis`(NSIS 3)가 PATH에 있어야 하고 `zip` 대신 PowerShell `Compress-Archive`를 써도 됩니다. Linux에서는 `apt install nsis zip`이면 됩니다. wine은 필요 없습니다(실행 파일 아이콘·버전 정보는 순수 JS 도구 `resedit`로 넣습니다).

### 식품 DB 넣기

`식단 → 식품 DB`의 안내대로 공공데이터포털 ‘전국통합식품영양성분정보(음식) 표준데이터’(식품의약품안전처) 또는 식품영양성분 데이터베이스에서 CSV(또는 JSON)를 내려받아 `파일 가져오기`로 넣습니다. 이 PC 안에 검색 색인을 만들고, 다시 가져오면 공식 자료만 바뀝니다(지난 식사 기록 값은 기록 당시 스냅샷 그대로). 값이 없는 칸은 ‘미확인’으로 두고 0으로 계산하지 않습니다.

### 게임 공지 AI 요약 (선택)

`설정 → 게임 공지 AI 요약`에서 Anthropic API 키를 넣고, 보내는 내용 안내를 확인한 뒤 켭니다. 키는 Windows 보안 저장소(DPAPI)로 암호화해 저장합니다. 공지의 게임 이름·제목·게시일·본문만 보내고 개인 데이터는 보내지 않습니다. 꺼져 있어도 원문 발췌와 원문 링크로 동작합니다. 자세한 검증 방식은 [docs/verification.md](docs/verification.md) 6절.

### 기술 스택과 선택 이유

- **Electron 33 + React 18 + TypeScript**: 기획서의 기본 후보 그대로입니다. 트레이·시스템 알림·자동 실행·절전 복귀 이벤트를 Electron이 기본 제공합니다.
- **SQLite = sql.js(WebAssembly)**: 기본 후보는 네이티브 모듈(better-sqlite3)이었지만, 네이티브 모듈은 Windows용 Electron ABI에 맞춘 빌드가 필요해 Linux에서 교차 빌드하거나 사용자의 PC에 빌드 도구가 없을 때 설치가 깨지기 쉽습니다. sql.js는 같은 SQLite 엔진·파일 형식을 쓰면서 네이티브 빌드가 필요 없습니다. 메모리에서 쓰고 **매 저장(트랜잭션 커밋)마다 임시 파일에 쓴 뒤 이름 바꾸기로 원자적으로 저장**하므로, 강제 종료돼도 마지막 커밋까지 남습니다. 개인용 데이터 규모(수 MB 이하)에서는 성능 문제가 없습니다.
- **@anthropic-ai/sdk**: 공지 요약 제공자(메인 프로세스에만 번들). 제공자 인터페이스는 `src/services/ai.ts`에 분리돼 있어 다른 제공자·모델을 붙일 수 있습니다.
- **esbuild**(메인·프리로드), **Vite**(화면), **vitest**(테스트), **electron-builder**(Windows 앱 폴더) + **NSIS**(설치 프로그램).

### 구조

```
electron/        메인 프로세스: 창·트레이·알림·예약 스캔·자동 갱신·백업·IPC
src/domain/      순수 규칙(네트워크·저장 없음): 날짜(KST), 반복 일정, 월간 달력, 기념일, 알림 슬롯,
                 브리핑, 운동 추천·지금 맞는 운동, 식사 피드백, 영양 계산·식품 파일 해석,
                 게임 소식 정규화·시각 파싱·정렬·중복
src/storage/     SQLite 저장소(버전 스키마·마이그레이션), 초기 관심 게임 설정 데이터
src/services/    서비스 계층(API), 소스 어댑터(RSS/Atom, 이터널 리턴, HoYoverse JSON), 공통 수집기,
                 AI 요약 인터페이스·검증(ai.ts)과 Anthropic 구현(anthropic.ts)
src/ui/          React 화면. 렌더러는 IPC로만 서비스에 접근
tests/           회귀 테스트와 픽스처
scripts/         빌드·패키징·E2E 검증 스크립트
resources/       두루 캐릭터(character.json, 초상 5종), 아이콘
```

### 데이터

- 위치: `%APPDATA%\Duru\duru.sqlite` (설정 화면에 경로 표시, `데이터 폴더 열기` 버튼)
- 스키마 버전: `meta.schema_version` (현재 2). 1→2 이전 전에 원본을 `backups\pre-migrate-v1-*.sqlite`로 보관합니다. 0.1.0으로 만든 DB 사본(`tests/fixtures/duru-v1.sqlite`)으로 이전을 검증합니다. 새 버전은 `src/storage/db.ts`의 `MIGRATIONS`에 추가합니다. 더 새 버전 DB는 열지 않습니다.
- 자동 백업: `%APPDATA%\Duru\backups\auto-YYYY-MM-DD.sqlite` 하루 1개, 최근 7개 보관
- 수동 백업·복원: 설정 화면. 복원 전 현재 데이터를 `backups\pre-restore-*.sqlite`로 남깁니다.
- `.gitignore`가 `*.sqlite`를 제외하므로 사용자 DB는 저장소에 커밋되지 않습니다(테스트 픽스처만 예외).
- AI 키: `%APPDATA%\Duru\ai-key.bin`(OS 보안 저장소로 암호화). 백업 파일에는 들어가지 않습니다.

### 알림과 중복 방지

알림 슬롯마다 `(종류, 대상 ID, 회차 날짜, 오프셋)`으로 고정 키를 만듭니다(예: `event:<id>:2026-12-03:30`). 30초마다, 그리고 절전 복귀·잠금 해제 때 마지막 스캔 이후 구간을 1분 겹쳐 다시 계산하고, **발송 이력 테이블에 `INSERT OR IGNORE`로 먼저 기록해 성공한 것만** 알립니다. 그래서 재처리·재시작·절전 복귀에도 같은 예약은 한 번만 나갑니다.

- 예정 시각에서 10분 넘게 늦었으면(절전, 앱 종료) 팝업 대신 앱 안 `놓친 알림`으로 남깁니다.
- 방해 금지 시간에는 앱 안 목록에 보관합니다.
- 앱이 완전히 종료된 동안의 실시간 알림은 지원하지 않습니다(기획서 범위). 다시 열면 최근 7일의 놓친 알림을 보여줍니다.
- 시간은 모두 한국 시간(KST, UTC+9) 기준입니다.

### 게임 소스 추가 방법

게임과 소스는 DB의 설정 데이터(`games`, `game_sources`)이고 대시보드는 이를 읽기만 합니다. 새 게임은 `계획 → 관심 게임 → 관심 게임 추가`로 넣고, 공개 RSS/Atom은 `지원 피드 연결`로 붙입니다. 별도 처리가 필요한 채널은 `src/services/adapters.ts`의 `SourceAdapter`(`parse(body, url) → ParsedItem[]`)를 구현해 `ADAPTERS`에 등록합니다. 수집 요청은 공개 URL에 대한 GET만 보내며 쿠키·사용자 데이터를 싣지 않고, 외부 HTML은 실행하지 않고 텍스트와 링크로만 다룹니다.

## 범위 밖 (이번 버전)

메일 연동, 캐릭터 교체, 클라우드 계정·동기화, 자유 대화, 음성, 진단·재활 처방, 영양값 AI 추정(값이 없으면 ‘미확인’).

검증 결과와 게임별 출처 상태는 [docs/verification.md](docs/verification.md)에 있습니다.
