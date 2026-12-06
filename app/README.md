# /app/ — MOTIF (PWA 셸)

모닝 인사이트(`/`), 다이어트(`/diet/`), 영어 복습(`/english/`), 12월 예산(`/budget/`)을
하나의 홈 화면 앱으로 묶는 껍데기다. 각 모듈 페이지는 손대지 않고 iframe으로 띄운다.
(매일 아침 빌드가 `index.html`을 새로 쓰기 때문에, 모듈 안에 탭 바를 심는 방식은 쓸 수 없다.)

## 구조

| 파일 | 설명 |
| --- | --- |
| `index.html` | 잠금 화면(숫자 키패드) · 상단 바 · 탭 바 · 설치 안내 |
| `app.css` | 앱 셸 스타일 (종이 흰 바탕 · 검정 괘선 · 세리프 제호) |
| `app-20261207.js` | PIN 한 번 풀기, 키 자동 복구, 탭 전환, 설치 배너, 서비스 워커 등록 |
| `manifest.webmanifest` | `name: MOTIF`, `start_url: /morning-insight/app/`, `scope: /morning-insight/` |
| `icons/` | `build/make_app_icons.py`로 생성 (192 · 512 · maskable · apple-touch) |
| `_preview.html` | 개발용. `?u=/morning-insight/app/&w=375&h=812&dbg=1` 로 375 폭 미리보기 |
| `../sw.js` | 서비스 워커. 셸은 프리캐시, 암호문(`.enc.json`)·발행 데이터(`data/*.json`)는 캐시 금지 |

## PIN은 한 번만

각 모듈은 원래대로 `localStorage`의 AES 키를 읽어 스스로 열린다. 앱 셸이 PIN을 받으면
그 PIN으로 **모든 모듈의 키를 미리 만들어** 각자의 저장 이름에 넣어 둔다.

| 모듈 | 저장 키 |
| --- | --- |
| 다이어트 | `diet_key_v1` |
| 영어 복습 | `en.key.v1` |
| 예산 | `budget_key_v1` |
| 커리어 | `career_key_v1` |

- **모닝 인사이트는 2026-12-07부터 평문 공개**다. `data/YYYY-MM-DD.json`을 그대로 읽으므로
  열쇠가 필요 없고, `mi_key_<날짜>` 같은 키도 만들지 않는다. 앱은 인사이트 탭을 iframe으로
  띄우기만 한다. 위 네 탭의 암호화는 그대로다.

- 앱을 열 때 필요한 키가 다 있으면 PIN을 묻지 않는다.
- **다시 빌드된 문서 대응**: 모듈의 `data.enc.json`은 새로 만들 때마다 salt가 바뀌므로 예전 키가
  무효가 된다. 그래서 (1) 하루 한 번 앱을 열 때 저장된 키가 지금 문서에 통하는지 확인해
  다시 만들고(`hy.verify.v1`에 날짜 기록), (2) 혹시 모듈이 잠긴 채 뜨면 iframe 안의 잠금 화면을
  감지해 그 자리에서 키를 고치고 다시 불러온다. 사용자는 잠금 화면을 보지 않는다.
- `hy.app.v1` = `{v, pin(난독화), ts, exp}`. 유효기간 1년, 열 때마다 연장. 상단 🔒를 누르면
  `hy.app.v1`과 모듈 키를 모두 지우고 잠근다.
- 데이터는 그대로 PBKDF2-SHA256(310,000회) + AES-256-GCM으로 암호화되어 있고, 셸은
  암호문만 받아 브라우저 안에서 푼다. 서버에는 평문이 없다. (인사이트만 예외 — 평문 발행)

## 탭

`insight` · `diet` · `english` · `budget` · `career`. 마지막 탭은 `hy.tab.v1`에 기억된다.
모듈 페이지의 자체 잠금 버튼(`#lockNow`, `.lock-now`, `#lockBtn`)은 앱 안에서만 CSS로 숨긴다.
