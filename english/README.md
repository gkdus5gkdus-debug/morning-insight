# /english/ — English Class Notes (비밀번호 잠금)

영어 수업노트를 복습하는 페이지다. 페이지에는 수업 내용이 없고, 모든 값은
`data.enc.json`(PBKDF2-SHA256 310,000회 + AES-256-GCM)에 암호화되어 있다.
비밀번호(12자리 영문+숫자)를 넣어야 복호화되어 화면이 그려진다.

- 라이브: https://gkdus5gkdus-debug.github.io/morning-insight/english/
- 수록 범위·수업 횟수·문장 수는 `meta`(lesson_count · grammar_count · vocab_count)에 들어 있다
- 자료 팩 2개: `핵심 동사`(동사에서 기초 제외) · `원어민 이디엄`(vloglish 기초·중급에서 중복·기초 제외)

## 화면 구성

하단 탭 3개. 선택한 탭은 이 브라우저에 기억된다.

### 🃏 플래시카드 (한→영 말하기)

한국어 상황 프롬프트를 먼저 보고, 카드를 누르면 영어 문장(표현)과 설명이 뒤집혀 나온다.
`🔊 영어로 듣기`로 en-US 음성(Web Speech API)을 들으며 따라 말한다.
`다시 보기 / 외웠음`을 누르면 그 카드의 복습 단계가 저장되고 **바로 다음 카드로 넘어간다**(마지막 카드면 처음으로).
상단 칩은 자료 팩(`핵심 동사` · `원어민 이디엄`)이 먼저, 이어서 수업별(날짜)이 나온다. 팩 칩은 남색 글씨로 구분된다.

덱 위 도구 줄:

- `랜덤 순서` — 켜면 무작위 순서(Fisher-Yates), 끄면 날짜순. **처음 방문에는 켜져 있다.**
- `다시 섞기` — 랜덤 순서를 새로 섞는다(켜져 있을 때만 보임).
- `미완료만` — 아직 `외웠음`을 한 번도 누르지 않은 카드만 덱에 남긴다(옆 숫자는 남은 장수).

보던 자리는 새로고침·재방문해도 이어진다. 필터마다 위치를 따로 기억한다.

| `localStorage` 키 | 내용 |
| --- | --- |
| `en.srs.v1` | 카드별 복습 단계·마지막 복습일 |
| `en.shuffle.v1` | 랜덤 순서 on/off (`1`/`0`) |
| `en.unlearned.v1` | 미완료만 on/off |
| `en.order.v1` | 무작위 순서(카드 id 배열) |
| `en.view_idx.v1` | 필터별로 보던 카드 위치 |
| `en.filter.v1` | 마지막으로 고른 칩 |
| `en.tab.v2` · `en.mywords.v1` | 마지막 탭 · 내 단어장 |

### 📅 수업별 노트

칩으로 수업이나 자료 팩을 고르고 `교정 문장 / 핵심 표현 / 발음` 섹션을 전환해 본다.
자료 팩은 `핵심 표현` 한 섹션으로 나오고, 제목 아래에 출처와 선별 범위가 붙는다.
각 표현에는 컨설턴트·미국 출장 상황에 맞춘 예문과 한국어 뜻이 붙어 있다.

### 🎯 오늘의 복습

1일 · 3일 · 7일 간격 복습. 오늘 볼 카드 수와 단계별 분포를 보여주고, 한 번에 20장씩 본다.
아직 복습일이 아니면 다음 복습일과 `지금 미리 복습하기`를 제공한다.
오늘 볼 카드가 없으면 현재 필터의 카드로 세션을 시작하고, `랜덤 순서`가 켜져 있으면 세션 순서도 섞는다.

## 파일

| 파일 | 설명 |
| --- | --- |
| `index.html` | 화면 전체(잠금 화면 + 3탭). 데이터는 런타임에 복호화해 채운다. |
| `data.enc.json` | 암호문. 평문·PIN은 저장소에 두지 않는다. |

## 갱신 방법

평문 소스는 저장소 밖(작업 공간의 `english/`)에 둔다. 저장소가 공개이기 때문이다.

```bash
python3 english/build_english.py        # english/src/*.json + english/packs/*.json → notes.json · notes.md · site/english/data.enc.json
python3 english/build_english.py --help
```

PIN은 `--pin`, 환경변수 `ENGLISH_PIN`, 또는 `english/.english-pin` 파일 순서로 읽는다.

새 수업을 추가할 때는 `english/src/YYYY-MM-DD.json`을 만들고 다시 빌드한다.
수업이 아닌 자료(단어장·이디엄 PDF 등)는 `english/packs/<이름>.json`으로 넣는다. `id`·`label`·`title`·`topic`·`source`·`vocab[]` 형식이고, 빌드하면 `pack: true`로 표시되어 수업 칩과 구분된다.
`--added`로 복습 기준일을 바꾸지 않으면 오늘 날짜가 카드의 `added`가 된다.

```bash
git add english && git commit -m "영어 수업노트 갱신" && git push
```

## 데이터 형식

```jsonc
{
  "meta": {
    "built": "2026-01-01", "added_date": "2026-01-01",
    "review_offsets": [1, 3, 7],
    "review_dates": ["2026-01-02", "2026-01-04", "2026-01-08"],
    "lesson_count": 0, "grammar_count": 0, "vocab_count": 0,
    "pack_count": 2, "pack_vocab_count": 0, "card_count": 0
  },
  "lessons": [
    {
      "id": "2026-01-01", "label": "01/01", "weekday": "금", "time": "18:30",
      "type": "Trial Class (50분)", "teacher": "선생님",
      "topic": "Free talk / interview prep",
      "grammar": [ { "id": "2026-01-01-G01", "en": "...", "ko": "...", "point": "...", "cue": "..." } ],
      "vocab":   [ { "id": "2026-01-01-V01", "term": "...", "ko": "...", "cue": "...",
                     "example": "...", "exampleKo": "...", "note": "..." } ],
      "pron":    [ { "text": "genre", "ko": "..." } ],
      "homework": "review the notes ! :)"
    },
    {
      "id": "pack-verbs", "label": "핵심 동사", "pack": true,
      "title": "...", "topic": "...", "source": "...", "teacher": "...", "type": "자료 팩",
      "vocab": [ { "id": "pack-verbs-V001", "term": "...", "ko": "...", "cue": "...",
                   "example": "...", "exampleKo": "...", "note": "..." } ]
    }
  ],
  "cards": [
    {
      "id": "2026-01-01-G01", "lesson": "2026-01-01", "kind": "g",
      "front": "한국어 프롬프트", "en": "영어 문장", "ko": "한국어 뜻",
      "point": "왜 이렇게 말하는지", "audio": "읽어 줄 영어",
      "added": "2026-01-01", "due": ["2026-01-02", "2026-01-04", "2026-01-08"], "mastered": false
    }
  ]
}
```

`kind`는 `g`(교정 문장) 또는 `v`(표현). 복습 단계는 브라우저에서 관리한다.
