#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""다이어트(인바디) 대시보드 빌드 — coach-log.md → 암호화 데이터 → data.enc.json

    python3 diet/update_diet.py                # 기본 경로로 갱신
    python3 diet/update_diet.py --help

하는 일
  1. `diet/web-data.json`(인바디 기준값·목표·룰·타깃) 과 `diet/coach-log.md`(날짜별 식단 상세) 를 읽어
     대시보드 페이로드(JSON)를 만든다.
     · 날짜별 끼니(아침/점심/간식/저녁/야식) 마다 메뉴별 kcal·단백질, 끼니 소계,
       하루 누적 합계·남은 양, 셀프체크(운동/단백질/음주), 비고·코치 코멘트까지 담는다.
  2. 페이로드를 PBKDF2-SHA256(310,000회) + AES-256-GCM 으로 암호화해
     `site/diet/data.enc.json` 에 쓴다(평문은 저장소에 남기지 않음).
  3. 같은 데이터로 `diet/인바디 대시보드.html` 안의 `DAILY_MEAL_LOG` 블록을 맞춰 준다(--no-sync-local 로 끔).
  4. 복호화 왕복 검증을 하고 결과를 출력한다.

PIN 은 --pin 또는 환경변수 DIET_PIN, 없으면 `/workspace/.motif_pass` 파일에서 읽는다.
(저장소는 공개라 비밀번호·평문 데이터는 저장소 안에 두지 않는다.)
"""
import argparse
import base64
import datetime as dt
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))          # <repo>/diet
REPO = os.path.dirname(HERE)                               # <repo>
WS = os.path.dirname(REPO)                                 # 작업 공간 루트

ITER = 310_000
AAD = "morning-insight/diet"
KDF_SALT_BYTES = 16
IV_BYTES = 12

DEFAULT_SRC = os.path.join(WS, "diet", "web-data.json")
DEFAULT_COACH = os.path.join(WS, "diet", "coach-log.md")
DEFAULT_LOCAL_HTML = os.path.join(WS, "diet", "인바디 대시보드.html")
DEFAULT_OUT = os.path.join(HERE, "data.enc.json")
DEFAULT_PIN_FILE = os.path.join(WS, ".motif_pass")

MEAL_ORDER = ["아침", "점심", "간식", "저녁", "야식"]
MEAL_ALIASES = {
    "아침": "아침", "조식": "아침",
    "점심": "점심", "중식": "점심",
    "간식": "간식", "오전간식": "간식", "오후간식": "간식", "점심후간식": "간식", "오전": "간식",
    "저녁": "저녁", "석식": "저녁",
    "야식": "야식", "밤간식": "야식", "저녁후간식": "야식", "야식/밤간식": "야식",
}
EMPTY_WORDS = ("미기록", "없음", "아직", "미확인", "안 먹", "안먹", "굶")
NOTE_LABELS_KEEP = ("비고", "메모", "코치", "코멘트", "특이", "컨디션", "수분", "물", "칼로리 메모")

DAY_HDR = re.compile(r"^####\s*(\d{4}-\d{2}-\d{2})")
BULLET = re.compile(r"^[-*]\s*\*\*(.+?)\*\*\s*[:：]\s*(.+)$")
PLAIN_BULLET = re.compile(r"^[-*]\s+(.+)$")
TOTAL_LABEL = re.compile(r"누적|합계|총\s*섭취")
CHECK_LABEL = re.compile(r"셀프\s*체크|자가\s*체크|체크\s*결과")
KCAL = re.compile(r"([\d,]+(?:\.\d+)?)\s*kcal", re.I)
PROT = re.compile(r"단백질[^\d()]{0,6}?([\d.]+)\s*g", re.I)
KCAL_LEFT = re.compile(r"([\d,]+(?:\.\d+)?)\s*kcal\s*여유")
KCAL_OVER_A = re.compile(r"(?:초과|오버)\s*([\d,]+(?:\.\d+)?)\s*kcal")
KCAL_OVER_B = re.compile(r"([\d,]+(?:\.\d+)?)\s*kcal\s*(?:초과|오버)")
PROT_LEFT = re.compile(r"([\d.]+)\s*g\s*남")
PAREN = re.compile(r"\(([^)]*)\)")


def _num(pat, text):
    if not text:
        return None
    m = pat.search(text)
    if not m:
        return None
    try:
        return float(m.group(1).replace(",", ""))
    except ValueError:
        return None


def _clean(text):
    return re.sub(r"\s+", " ", text.replace("**", "").replace("~", "")).strip(" .·")


# ── 메뉴 한 줄 파싱 ─────────────────────────────────────────────────
def _parse_menu_chunk(chunk):
    """'닭가슴살 샐러드(약 380 kcal, 단백질 34g)'
    → {'name': '닭가슴살 샐러드', 'kcal': 380, 'protein': 34.0, 'detail': ''}"""
    raw = chunk.strip()
    kcal = _num(KCAL, raw)
    prot = _num(PROT, raw)

    name = raw
    details = []
    for m in PAREN.finditer(raw):
        inner = m.group(1)
        if re.search(r"kcal|단백질", inner, re.I):
            continue                      # 수치 괄호는 이름에서 빼고 값으로만 쓴다
        details.append(_clean(inner))
    name = PAREN.sub(" ", raw)
    name = _clean(name)
    name = re.sub(r"^[-·•]\s*", "", name)
    if not name:
        name = _clean(PAREN.sub(" ", raw)) or _clean(raw)

    return {
        "name": name,
        "kcal": int(round(kcal)) if kcal is not None else None,
        "protein": round(prot, 1) if prot is not None else None,
        "detail": " · ".join(d for d in details if d),
    }


def _tail_detail(tail):
    """'→ **소계 약 640 kcal · 단백질 약 38g** (지방 12g)'
    → '지방 12g'"""
    out = []
    for m in PAREN.finditer(tail):
        inner = m.group(1)
        if re.search(r"kcal|단백질", inner, re.I):
            continue
        inner = _clean(inner)
        if inner:
            out.append(inner)
    return " · ".join(out)


def parse_meal_body(raw):
    """끼니 한 줄 → (items, 소계 kcal, 소계 단백질, 끼니 메모)"""
    body = raw.replace("**", "")
    main, arrow, tail = body.partition("→")
    tail = tail if arrow else ""

    # 메뉴 구분은 공백으로 둘러싼 ' + ' 만 인정한다 ("7g+" 처럼 수치 뒤에 붙은 + 는 이름의 일부)
    chunks = [c for c in re.split(r"\s+\+\s+", main) if c.strip() and re.search(r"[0-9A-Za-z가-힣]", c)]
    items = [_parse_menu_chunk(c) for c in chunks]

    sub_kcal = _num(KCAL, tail) if tail else None
    sub_prot = _num(PROT, tail) if tail else None
    extra = _tail_detail(tail) if tail else ""

    if tail and len(items) == 1 and "소계" not in tail:
        # 메뉴 하나의 수치가 화살표 뒤에 적힌 경우 (예: 간식)
        it = items[0]
        if it["kcal"] is None:
            it["kcal"] = int(round(sub_kcal)) if sub_kcal is not None else None
        if it["protein"] is None:
            it["protein"] = round(sub_prot, 1) if sub_prot is not None else None
        if extra:
            it["detail"] = " · ".join(x for x in (it["detail"], extra) if x)
        extra = ""
    elif extra and items:
        items[-1]["detail"] = " · ".join(x for x in (items[-1]["detail"], extra) if x)

    if len(items) == 1 and not tail:
        sub_kcal, sub_prot = items[0]["kcal"], items[0]["protein"]

    if sub_kcal is None:
        vals = [it["kcal"] for it in items if it["kcal"] is not None]
        sub_kcal = sum(vals) if vals else None
    if sub_prot is None:
        vals = [it["protein"] for it in items if it["protein"] is not None]
        sub_prot = sum(vals) if vals else None

    return items, sub_kcal, sub_prot


def _label(body):
    """'없음 (간헐적 공복)' 처럼 수치 없는 끼니 표시"""
    txt = _clean(body)
    return txt


# ── 셀프체크 한 줄 파싱 ─────────────────────────────────────────────
def parse_checks(raw):
    """'운동 미확인 / 단백질 미달(55g/80g) / 비음주 미확인 / 야식 먹음' → {'protein': '아직', 'lateSnack': '먹음'}"""
    out = {}
    for token in re.split(r"[/·|]", raw.replace("**", "")):
        t = token.strip()
        if not t:
            continue
        if "운동" in t:
            v = _clean(t.replace("운동", ""))
            if any(w in v for w in ("헬스", "웨이트")):
                out["workout"] = "헬스"
            elif "클라" in v:
                out["workout"] = "클라이밍"
            elif "러닝" in v or "달리기" in v or "산책" in v:
                out["workout"] = "러닝"
            elif "휴식" in v:
                out["workout"] = "휴식"
            elif "완료" in v or "달성" in v:
                out["workout"] = "완료"   # 예전 기록 호환용(선택지에서는 뺐다)
        elif "단백질" in t:
            if "미달" in t or "부족" in t or "아직" in t or "진행" in t:
                out["protein"] = "아직"
            elif "완료" in t or "달성" in t or "충족" in t:
                out["protein"] = "완료"
        elif "야식" in t:
            if "미달" in t or "야식 먹" in t:
                out["lateSnack"] = "먹음"
            elif "안 먹" in t or "안먹" in t or "굶" in t:
                out["lateSnack"] = "안 먹음"
            elif "먹음" in t or "섭취" in t:
                out["lateSnack"] = "먹음"
        elif "음주" in t or "술" in t:
            if "미확인" in t or "미체크" in t:
                continue
            if "안 마" in t or "안마" in t or "비음주 완료" in t or "절제" in t or "없음" in t:
                out["alcohol"] = "안 마심"
            elif "미달" in t:
                out["alcohol"] = "마심"      # '비음주 미달' = 술을 마신 날
            elif "마심" in t or "음주함" in t or "O" == t:
                out["alcohol"] = "마심"
    return out


# ── coach-log.md 파싱 ───────────────────────────────────────────────
def parse_coach_log(path):
    """{'2026-12-01': {kcal, protein, meals[], items[], checks{}, notes[], ...}}"""
    days = {}
    cur = None

    def new_day(date):
        return {
            "date": date, "meals": [], "notes": [], "checks": {},
            "total": None, "sum_kcal": 0.0, "sum_protein": 0.0,
        }

    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.rstrip("\n")
            m = DAY_HDR.match(line)
            if m:
                cur = new_day(m.group(1))
                days[cur["date"]] = cur
                continue
            if cur is None:
                continue
            if line.startswith("### ") or line.startswith("## "):
                cur = None
                continue

            mb = BULLET.match(line.strip())
            if mb:
                label_raw, body = mb.group(1), mb.group(2)
                label = re.sub(r"\s+", "", label_raw)
                if TOTAL_LABEL.search(label):
                    cur["total"] = body
                    continue
                if CHECK_LABEL.search(label):
                    cur["checks"].update(parse_checks(body))
                    continue
                meal = MEAL_ALIASES.get(label)
                if meal is None:
                    # '저녁(추가, 21:04)' 처럼 괄호가 붙은 끼니도 같은 끼니로 본다
                    meal = MEAL_ALIASES.get(re.sub(r"\(.*\)$", "", label))
                if meal:
                    cleaned = body.strip()
                    plain = cleaned.replace("*", "").strip()
                    if not plain:
                        continue
                    if plain.startswith(EMPTY_WORDS):
                        cur["meals"].append({
                            "meal": meal, "empty": True, "text": _label(cleaned),
                            "items": [], "kcal": None, "protein": None, "note": "",
                        })
                        continue
                    items, k, p = parse_meal_body(cleaned)
                    cur["meals"].append({
                        "meal": meal, "empty": False, "text": _label(cleaned),
                        "items": items,
                        "kcal": int(round(k)) if k is not None else None,
                        "protein": round(p, 1) if p is not None else None,
                        "note": "",
                    })
                    if k:
                        cur["sum_kcal"] += k
                    if p:
                        cur["sum_protein"] += p
                    continue
                # 그 밖의 굵은 항목은 비고·코치 코멘트로 보관
                if any(w in label for w in NOTE_LABELS_KEEP) or len(label) <= 12:
                    cur["notes"].append({"label": _clean(label_raw), "text": _clean(body)})
                continue

            # 굵지 않은 불릿도 날짜 블록 안이면 코멘트로 남긴다
            mp = PLAIN_BULLET.match(line.strip())
            if mp:
                txt = _clean(mp.group(1))
                if len(txt) >= 4 and not txt.startswith(("운동 기록", "음주 기록")):
                    cur["notes"].append({"label": "", "text": txt})

    out = {}
    for date, d in days.items():
        if not d["meals"] and d["total"] is None:
            continue

        kcal = prot = None
        # '**미확인** (권장 1,500 kcal · 단백질 목표 80g)' 처럼 누적값이 미확인인 날은
        # 괄호 안의 목표 수치를 섭취량으로 읽지 않는다.
        total_unknown = bool(d["total"]) and (
            d["total"].replace("**", "").strip().startswith(EMPTY_WORDS)
            or d["total"].split("(")[0].replace("**", "").strip().startswith(EMPTY_WORDS)
        )
        if d["total"] and not total_unknown:
            kcal = _num(KCAL, d["total"])
            prot = _num(PROT, d["total"])

        meals = []
        for meal in d["meals"]:
            same = [x for x in meals if x["meal"] == meal["meal"]]
            if same:
                same[0]["items"].extend(meal["items"])
                if meal["kcal"] is not None:
                    base = same[0]["kcal"] or 0
                    same[0]["kcal"] = int(round(base + meal["kcal"]))
                if meal["protein"] is not None:
                    base = same[0]["protein"] or 0
                    same[0]["protein"] = round(base + meal["protein"], 1)
            else:
                meals.append(dict(meal))
        order = {m: i for i, m in enumerate(MEAL_ORDER)}
        meals.sort(key=lambda x: order.get(x["meal"], 99))

        if kcal is None:
            v = [x["kcal"] for x in meals if x["kcal"] is not None]
            kcal = sum(v) if v else None
        if prot is None:
            v = [x["protein"] for x in meals if x["protein"] is not None]
            prot = sum(v) if v else None

        kcal_left = _num(KCAL_LEFT, d["total"]) if d["total"] else None
        prot_left = _num(PROT_LEFT, d["total"]) if d["total"] else None
        if kcal_left is None and d["total"]:
            over = KCAL_OVER_A.search(d["total"]) or KCAL_OVER_B.search(d["total"])
            if over:
                kcal_left = -float(over.group(1).replace(",", ""))

        items = []
        for meal in meals:
            if meal["empty"]:
                continue
            if meal["items"]:
                for it in meal["items"]:
                    bits = []
                    if it["kcal"] is not None:
                        bits.append(f"약 {int(it['kcal']):,} kcal")
                    if it["protein"] is not None:
                        pg = int(it["protein"]) if float(it["protein"]).is_integer() else it["protein"]
                        bits.append(f"단백질 {pg}g")
                    tail = (" (" + " · ".join(bits) + ")") if bits else ""
                    items.append(f"{meal['meal']}: {it['name']}{tail}")
            elif meal["text"]:
                items.append(f"{meal['meal']}: {meal['text']}")

        rec = {
            "kcal": int(round(kcal)) if kcal is not None else None,
            "protein": int(round(prot)) if prot is not None else None,
            "source": "누적" if kcal is not None and d["total"] else "항목합",
            "meals": meals,
            "items": items,
        }
        if kcal_left is not None:
            rec["kcalLeft"] = int(round(kcal_left))
        if prot_left is not None:
            rec["proteinLeft"] = int(round(prot_left))
        if d["notes"]:
            rec["notes"] = d["notes"]
        if d["checks"]:
            rec["checks"] = d["checks"]
        out[date] = rec

    return dict(sorted(out.items()))


# ── 페이로드 조립 ───────────────────────────────────────────────────
def build_payload(src, days, now_kst):
    for key in ("body", "targets", "goals"):
        if key not in src:
            raise SystemExit(f"web-data.json 에 '{key}' 가 없습니다.")
    payload = dict(src)
    payload["days"] = days

    # 셀프체크 기본값: coach-log 에 적힌 그날의 체크 → web-data.json 의 수동 지정이 우선
    checks = {}
    for date, d in days.items():
        if d.get("checks"):
            checks[date] = dict(d["checks"])
    for date, val in (src.get("checks") or {}).items():
        checks.setdefault(date, {}).update(val)

    # 야식 규칙: 야식 얘기를 따로 하지 않은 날은 '야식 안 먹기' 완료로 본다.
    # (미달·야식 섭취가 명시된 날은 그대로 둔다 — 체크 줄에 적혀 있으면 유지, 없는데 야식 끼니가 있으면 '먹음')
    for date, d in days.items():
        c = checks.setdefault(date, {})
        if c.get("lateSnack"):
            continue
        late = [m for m in d.get("meals", []) if m.get("meal") == "야식"]
        if any(not m.get("empty") for m in late):
            c["lateSnack"] = "먹음"
        else:
            c["lateSnack"] = "안 먹음"
    checks = {k: v for k, v in checks.items() if v}
    payload["checks"] = checks

    # 하루 목표(칼로리·단백질)를 기록마다 함께 남겨 과거 기록도 같은 기준으로 그린다
    tgt = src.get("targets", {})
    for d in days.values():
        d.setdefault("kcalTarget", tgt.get("kcal"))
        d.setdefault("proteinTarget", tgt.get("protein"))

    payload["builtAt"] = now_kst.strftime("%Y-%m-%dT%H:%M:%S+09:00")
    payload["schema"] = 2
    return payload


# ── 암호화 ──────────────────────────────────────────────────────────
def encrypt(payload, pin, out_path):
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

    plain = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    salt = os.urandom(KDF_SALT_BYTES)
    iv = os.urandom(IV_BYTES)
    key = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt,
                     iterations=ITER).derive(pin.encode("utf-8"))
    ct = AESGCM(key).encrypt(iv, plain, AAD.encode("utf-8"))

    doc = {
        "v": 1,
        "kind": "diet",
        "updated": payload.get("updated", ""),
        "kdf": {"alg": "PBKDF2", "hash": "SHA-256", "iter": ITER,
                "salt": base64.b64encode(salt).decode()},
        "cipher": {"alg": "AES-256-GCM", "iv": base64.b64encode(iv).decode(), "aad": AAD},
        "ct": base64.b64encode(ct).decode(),
    }
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))

    # 왕복 검증
    back = AESGCM(PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt,
                             iterations=ITER).derive(pin.encode("utf-8"))).decrypt(
        base64.b64decode(doc["cipher"]["iv"]), base64.b64decode(doc["ct"]), AAD.encode("utf-8"))
    if json.loads(back.decode("utf-8")) != payload:
        raise SystemExit("복호화 왕복 검증 실패")
    return len(plain), os.path.getsize(out_path)


# ── 로컬 HTML 의 DAILY_MEAL_LOG 동기화 ──────────────────────────────
def sync_local_html(path, days, targets):
    if not os.path.exists(path):
        print(f"  · 로컬 HTML 없음(건너뜀): {path}")
        return False
    with open(path, encoding="utf-8") as f:
        html = f.read()
    if "const DAILY_MEAL_LOG" not in html:
        print("  · 로컬 HTML 에 DAILY_MEAL_LOG 블록이 없어 건너뜀")
        return False

    payload_days = {}
    for date, d in days.items():
        payload_days[date] = {
            "kcal": d["kcal"] if d["kcal"] is not None else 0,
            "protein": d["protein"] if d["protein"] is not None else 0,
            "items": d["items"],
        }
    block = "const DAILY_MEAL_LOG = " + json.dumps(payload_days, ensure_ascii=False, indent=2)

    # 기존 파일의 들여쓰기(2칸)에 맞춰 정리
    lines = block.split("\n")
    block = "\n".join([lines[0]] + ["  " + ln for ln in lines[1:]]) + ";"

    new_html, n = re.subn(r"const DAILY_MEAL_LOG = \{.*?\n  \};", block, html, flags=re.S)
    if n != 1:
        print(f"  · 로컬 HTML DAILY_MEAL_LOG 치환 실패(match={n}) — 건너뜀")
        return False

    # 단백질 목표 상수도 맞춰 준다
    goal = int(targets.get("protein", 80))
    new_html = re.sub(r"const PROTEIN_GOAL_G = \d+;", f"const PROTEIN_GOAL_G = {goal};", new_html)

    with open(path, "w", encoding="utf-8") as f:
        f.write(new_html)
    return True


# ── main ────────────────────────────────────────────────────────────
def read_pin(args):
    if args.pin:
        pin = args.pin
    elif os.environ.get("DIET_PIN"):
        pin = os.environ["DIET_PIN"].strip()
    elif os.path.exists(DEFAULT_PIN_FILE):
        pin = open(DEFAULT_PIN_FILE, encoding="utf-8").read().strip()
    else:
        pin = ""
    if len(pin) < 8:
        raise SystemExit("비밀번호(8자 이상)가 필요합니다: --pin … 또는 /workspace/.motif_pass")
    return pin


def main():
    ap = argparse.ArgumentParser(description="다이어트 대시보드 암호화 데이터(data.enc.json) 생성")
    ap.add_argument("--src", default=DEFAULT_SRC, help="web-data.json 경로")
    ap.add_argument("--coach", default=DEFAULT_COACH, help="coach-log.md 경로")
    ap.add_argument("--out", default=DEFAULT_OUT, help="출력 data.enc.json 경로")
    ap.add_argument("--pin", help="비밀번호 (없으면 DIET_PIN 환경변수/ /workspace/.motif_pass)")
    ap.add_argument("--local-html", default=DEFAULT_LOCAL_HTML,
                    help="로컬 대시보드 HTML (DAILY_MEAL_LOG 동기화 대상)")
    ap.add_argument("--no-sync-local", action="store_true", help="로컬 HTML 동기화 생략")
    args = ap.parse_args()

    pin = read_pin(args)
    now_kst = dt.datetime.now(dt.timezone(dt.timedelta(hours=9)))

    with open(args.src, encoding="utf-8") as f:
        src = json.load(f)
    days = parse_coach_log(args.coach)
    payload = build_payload(src, days, now_kst)

    plain_len, out_size = encrypt(payload, pin, args.out)
    print(f"OK  {args.out}")
    print(f"    페이로드 {plain_len:,} bytes → 암호문 {out_size:,} bytes · PBKDF2 {ITER:,}회 · 왕복검증 ok")
    print(f"    식단 기록 {len(days)}일: " + ", ".join(
        f"{d}({days[d]['kcal'] or '-'}kcal/{days[d]['protein'] or '-'}g/{len(days[d]['meals'])}끼)"
        for d in list(days)[-6:]))

    if not args.no_sync_local:
        done = sync_local_html(args.local_html, days, src.get("targets", {}))
        print(f"    로컬 HTML 동기화: {'갱신' if done else '생략'} — {args.local_html}")
    print("\n다음: git add diet && git commit -m '다이어트 대시보드 데이터 갱신' && git push")


if __name__ == "__main__":
    main()
