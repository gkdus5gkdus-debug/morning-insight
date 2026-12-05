/* ══════════════════════════════════════════════════════════
   MORNING INSIGHT · 2026-12-01
   PIN 잠금(PBKDF2 310,000회 + AES-256-GCM) → 복호화 → 렌더링
   ══════════════════════════════════════════════════════════ */
(function () {
  "use strict";

  var DEFAULT_DATE = "2026-12-02";
  var SRC = "data/" + DEFAULT_DATE + ".enc.json";
  var STORE_KEY = "mi_key_" + DEFAULT_DATE;
  var DATES = [{ d: DEFAULT_DATE, label: "12.2 (수)", long: "2026년 12월 2일 수요일" }];
  var CUR = DEFAULT_DATE;
  var encDoc = null;      // 암호문 문서
  var DATA = null;        // 복호화된 페이로드
  var sessionKey = null;  // CryptoKey (메모리)

  /* ── 유틸 ───────────────────────────────────────────── */
  function $(id) { return document.getElementById(id); }

  function b64ToBytes(b64) {
    var bin = atob(b64), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function bytesToB64(bytes) {
    var bin = "", arr = new Uint8Array(bytes);
    for (var i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
    return btoa(bin);
  }
  var store = {
    get: function () { try { return localStorage.getItem(STORE_KEY); } catch (e) { return null; } },
    set: function (v) { try { localStorage.setItem(STORE_KEY, v); } catch (e) {} },
    clear: function () { try { localStorage.removeItem(STORE_KEY); } catch (e) {} }
  };

  /* ── 암호 ───────────────────────────────────────────── */
  function deriveKey(pin, salt, iter) {
    var enc = new TextEncoder();
    return crypto.subtle.importKey("raw", enc.encode(pin), { name: "PBKDF2" }, false, ["deriveKey"])
      .then(function (base) {
        return crypto.subtle.deriveKey(
          { name: "PBKDF2", salt: salt, iterations: iter, hash: "SHA-256" },
          base, { name: "AES-GCM", length: 256 }, true, ["decrypt"]
        );
      });
  }
  function decryptWith(key, doc) {
    return crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64ToBytes(doc.cipher.iv),
        additionalData: new TextEncoder().encode(doc.cipher.aad || "") },
      key, b64ToBytes(doc.ct)
    ).then(function (buf) {
      return JSON.parse(new TextDecoder().decode(buf));
    });
  }
  function loadDoc() {
    if (encDoc) return Promise.resolve(encDoc);
    return fetch(SRC, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(function (doc) { encDoc = doc; return doc; });
  }

  /* ── 발행일 목록 ──────────────────────────────────── */
  function loadDates() {
    return fetch("data/dates.json", { cache: "no-cache" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (j && j.dates && j.dates.length) { DATES = j.dates; }
        return DATES;
      })
      .catch(function () { return DATES; });
  }
  function findDate(d) {
    for (var i = 0; i < DATES.length; i++) if (DATES[i].d === d) return DATES[i];
    return null;
  }
  function pickDate() {
    var m = /[?&]d=(\d{4}-\d{2}-\d{2})/.exec(location.search);
    if (m && findDate(m[1])) return m[1];
    return DATES[0].d;
  }
  function applyDateMeta() {
    var it = findDate(CUR) || DATES[0];
    var ld = document.getElementById("lockDate");
    if (ld) ld.textContent = it.long || it.label;
    var fc = document.getElementById("footDate");
    if (fc) fc.textContent = it.d.replace(/-/g, ".") + " · 개인용 브리핑 · 무단 배포 금지";
    document.title = "MORNING INSIGHT · " + (it.long || it.label);
  }
  function buildSelect() {
    var sel = document.getElementById("dateSelect");
    if (!sel) return;
    sel.innerHTML = DATES.map(function (it) {
      return '<option value="' + it.d + '"' + (it.d === CUR ? " selected" : "") + ">" +
        it.d.replace(/-/g, ".") + " (" + it.label.replace(/[^가-힣]/g, "") + ")</option>";
    }).join("");
    sel.addEventListener("change", function () {
      location.href = "?d=" + sel.value + "#/home";
    });
  }

  /* ── 잠금 화면 ──────────────────────────────────────── */
  var lockEl = $("lock"), appEl = $("app");
  var pinInput = $("pinInput"), pinErr = $("lockErr"), lockForm = $("lockForm");

  function showLock(msg) {
    appEl.hidden = true;
    lockEl.hidden = false;
    lockEl.style.display = "";
    pinInput.value = "";
    pinErr.textContent = msg || "";
    setTimeout(function () { pinInput.focus(); }, 60);
  }
  function showApp() {
    lockEl.style.display = "none";
    lockEl.hidden = true;
    appEl.hidden = false;
  }

  function unlock(pin, remember) {
    return loadDoc().then(function (doc) {
      return deriveKey(pin, b64ToBytes(doc.kdf.salt), doc.kdf.iter).then(function (key) {
        return decryptWith(key, doc).then(function (data) {
          sessionKey = key;
          if (remember) {
            crypto.subtle.exportKey("raw", key).then(function (raw) {
              store.set(bytesToB64(raw));
            }).catch(function () {});
          } else { store.clear(); }
          return data;
        });
      });
    });
  }

  var busy = false;
  lockForm.addEventListener("submit", function (e) {
    e.preventDefault();
    if (busy) return;
    var pin = (pinInput.value || "").trim();
    if (!pin) {
      pinErr.textContent = "비밀번호를 입력해 주세요.";
      return;
    }
    busy = true;
    $("lockSubmit").disabled = true;
    pinErr.textContent = "확인하고 있어요…";
    unlock(pin, $("rememberChk").checked).then(function (data) {
      start(data);
    }).catch(function (err) {
      busy = false;
      $("lockSubmit").disabled = false;
      pinErr.textContent = "비밀번호가 맞지 않아요. 다시 입력해 주세요.";
      pinInput.value = "";
      pinInput.focus();
      lockEl.querySelector(".lock-card").classList.remove("shake");
      void lockEl.offsetWidth;
      lockEl.querySelector(".lock-card").classList.add("shake");
    });
  });

  pinInput.addEventListener("input", function () {
    if (!busy) pinErr.textContent = "";
  });

  $("lockNow").addEventListener("click", function () {
    store.clear();
    sessionKey = null;
    DATA = null;
    showLock("잠갔어요. 비밀번호를 다시 입력해 주세요.");
    if (location.hash) location.hash = "";
  });

  /* ── 라우팅 ─────────────────────────────────────────── */
  var NAV = ["home", "news", "podcast", "english"];

  function route() {
    if (!DATA) return;
    var h = (location.hash || "#/home").replace(/^#\/?/, "");
    var parts = h.split("/");
    var view = parts[0] || "home";
    var arg = parts[1] || "";

    var active = view === "article" ? "news" : view;
    NAV.forEach(function (n) {
      var a = document.querySelector('.catnav a[data-nav="' + n + '"]');
      if (a) a.classList.toggle("on", n === active);
    });

    var html;
    if (view === "article" && arg) html = viewArticle(arg);
    else if (view === "news") html = viewNews();
    else if (view === "charts") html = viewCharts();
    else if (view === "podcast") html = viewPodcast();
    else if (view === "english") html = viewEnglish();
    else html = viewHome();

    $("view").innerHTML = html;
    window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
    if (view === "english") { wireEnglish(); wireQuiz(); }
    if (view === "podcast") wirePodcast();
    if (view === "article" && arg) wireArticle(arg);
  }
  window.addEventListener("hashchange", route);

  /* ── 공통 조각 ──────────────────────────────────────── */
  function art(id) {
    for (var i = 0; i < DATA.articles.length; i++) if (DATA.articles[i].id === id) return DATA.articles[i];
    return null;
  }
  function tickerHTML() {
    return DATA.ticker.map(function (t) {
      var cls = t.dir === "down" ? "down" : "up";
      var arrow = t.dir === "down" ? "▼" : "▲";
      return '<span class="tk"><span class="k">' + t.k + "</span>" +
        "<b>" + t.v + "</b>" +
        '<span class="' + cls + '">' + arrow + " " + t.d + "</span>" +
        '<span class="note">(' + t.note + ")</span></span>";
    }).join('<span class="tk bar">|</span>');
  }

  function storyHTML(a, kind) {
    var thumb = kind === "lead" || kind === "sm"
      ? '<figure><img src="' + a.chart.src + '" alt="' + a.chart.alt + '" loading="lazy"></figure>' : "";
    return '<a class="story ' + kind + '" href="#/article/' + a.id + '">' + thumb +
      '<span class="kick">' + a.kicker + "</span>" +
      "<h3>" + a.title + "</h3>" +
      "<p>" + a.dek + "</p>" +
      '<span class="meta">' + a.date + " · " + a.section + "</span></a>";
  }

  /* ── 홈 ─────────────────────────────────────────────── */
  function viewHome() {
    var brief = DATA.brief.map(function (b) {
      return '<div class="item"><div class="no">' + b.no + '</div>' +
        '<div class="fig">' + b.fig + "</div><p>" + b.x + "</p></div>";
    }).join("");

    var indRows = DATA.indicators.map(function (r) {
      return "<tr><td>" + r.k + "</td><td class=\"num\">" + r.v + "</td>" +
        '<td class="chg ' + r.dir + '">' + r.d + "</td><td class=\"note\">" + r.note + "</td></tr>";
    }).join("");

    return '<div class="brief3">' + brief + "</div>" +

      '<div class="sec-head"><span class="no">01</span><h2>뉴스</h2>' +
      '<a class="aside" href="#/news">전체 보기 ›</a></div>' +

      '<div class="home-grid">' +
        '<div class="col">' + storyHTML(art("a2"), "sm") + storyHTML(art("a3"), "sm") + "</div>" +
        '<div class="col">' + storyHTML(art("a1"), "lead") + "</div>" +
        '<div class="col">' + storyHTML(art("a4"), "xs") + storyHTML(art("a5"), "xs") + "</div>" +
      "</div>" +

      '<div class="sec-head"><span class="no">02</span><h2>오늘의 지표 · 코너</h2>' +
      '<span class="aside">기준일 함께 표기</span></div>' +

      '<div class="bottom-grid">' +
        '<div><div class="mini-title">핵심 지표 비교</div>' +
          '<table class="ind"><thead><tr><th>지표</th><th style="text-align:right">현재</th>' +
          '<th style="text-align:right">변동</th><th style="text-align:right">기준</th></tr></thead>' +
          "<tbody>" + indRows + "</tbody></table></div>" +
        '<a class="corner" href="#/podcast"><span class="badge">🎙️</span>' +
          '<span class="kick">' + podFormat() + " · " + durKo(DATA.podcast.duration) + "</span>" +
          "<h3>" + DATA.podcast.title + "</h3>" +
          "<p>" + (DATA.podcast.blurb || "") + "</p>" +
          '<span class="go">팟캐스트 듣기 →</span></a>' +
        '<a class="corner" href="#/english"><span class="badge">🇺🇸</span>' +
          '<span class="kick">' + DATA.english.outlet + " 전문 · " + DATA.english.dateShort + "</span>" +
          "<h3>" + DATA.english.koHeadline + "</h3>" +
          "<p>" + DATA.english.summary + "</p>" +
          '<span class="go">ENGLISH 열기 →</span></a>' +
      "</div>";
  }

  /* ── 뉴스 목록 ──────────────────────────────────────── */
  function viewNews() {
    var items = DATA.articles.map(function (a) {
      return '<a class="news-item" href="#/article/' + a.id + '">' +
        '<div class="kick">' + a.kicker + "</div>" +
        "<h3>" + a.title + "</h3><p>" + a.dek + "</p>" +
        '<div class="meta">' + a.date + " · " + a.section + " · 읽는 시간 " + a.readTime + "</div></a>";
    }).join("");
    return '<div class="narrow"><div class="sec-head"><span class="no">01</span><h2>뉴스</h2>' +
      '<span class="aside">오늘 5건</span></div><div class="news-list">' + items + "</div></div>";
  }

  /* ── 기사 리더 ──────────────────────────────────────── */
  function bodyHTML(items) {
    return items.map(function (b) {
      if (b.t === "p") return "<p>" + b.x + "</p>";
      if (b.t === "h") return "<h3>" + b.x + "</h3>";
      if (b.t === "quote") return '<div class="quote">' + b.x + "</div>";
      if (b.t === "ul") return "<ul>" + b.items.map(function (i) { return "<li>" + i + "</li>"; }).join("") + "</ul>";
      return "";
    }).join("");
  }
  function viewArticle(id) {
    var a = art(id);
    if (!a) return viewNews();

    var body = a.body.slice();
    var cut = -1;
    for (var i = 0; i < body.length; i++) {
      if (body[i].t === "h" && body[i].x.indexOf("컨설턴트") === 0) { cut = i; break; }
    }
    var main = cut >= 0 ? body.slice(0, cut) : body;
    var consult = cut >= 0 ? body.slice(cut + 1) : [];

    var table = "";
    if (a.table) {
      table = '<table class="data"><caption>' + a.table.title + "</caption><thead><tr>" +
        a.table.head.map(function (h) { return "<th>" + h + "</th>"; }).join("") +
        "</tr></thead><tbody>" +
        a.table.rows.map(function (r) {
          return "<tr>" + r.map(function (c) { return "<td>" + c + "</td>"; }).join("") + "</tr>";
        }).join("") + "</tbody></table>";
    }

    var consultHTML = consult.length
      ? '<div class="consultant"><h4>컨설턴트 시사점</h4>' +
        bodyHTML(consult) + "</div>" : "";

    var nx = art(a.next);
    var nextHTML = nx
      ? '<a class="next-art" href="#/article/' + nx.id + '"><div class="kick">다음 기사 →</div>' +
        "<h3>" + nx.title + "</h3></a>" : "";

    return '<div class="reader">' +
      '<a class="back" href="#/home">← 홈으로</a>' +
      '<div class="reader-kick">' + a.kicker +
        ' <span class="date">· ' + a.date + " · 읽는 시간 " + a.readTime + "</span></div>" +
      "<h1>" + a.title + "</h1>" +
      '<p class="dek">' + a.dek + "</p>" +
      "<figure><img src=\"" + a.chart.src + "\" alt=\"" + a.chart.alt + "\">" +
        "<figcaption>" + a.chart.caption +
        ' <span class="credit">' + a.chart.credit + "</span></figcaption></figure>" +
      '<div class="reader-body">' + bodyHTML(main) + table + "</div>" +
      consultHTML +
      qaHTML(a) +
      '<p class="src">' + a.source + "</p>" +
      nextHTML +
      "</div>";
  }

  /* ── 기사 하단 Q&A ──────────────────────────────────── */
  function qaHTML(a) {
    if (!a.qa || !a.qa.length) return "";
    var items = a.qa.map(function (item, i) {
      return '<div class="qa-item">' +
        '<button type="button" class="qa-q" aria-expanded="false">' +
        '<span class="qa-no">Q' + (i + 1) + "</span>" +
        '<span class="qa-txt">' + item.q + "</span>" +
        '<span class="qa-sign" aria-hidden="true">+</span></button>' +
        '<div class="qa-a" hidden>' + item.a +
        '<button type="button" class="qa-mini" data-q="' + i + '">이 질문 복사</button>' +
        "</div></div>";
    }).join("");

    return '<section class="qa" id="qaSec">' +
      '<h4><span class="emoji">💬</span> 이 기사 더 물어보기</h4>' +
      '<p class="qa-sub">질문을 누르면 바로 답이 열려요. 직접 쓴 질문은 복사해서 피클 채팅창에 붙여넣으면 이어서 답해 줘요.</p>' +
      '<div class="qa-list">' + items + "</div>" +
      '<div class="qa-ask">' +
      '<label class="qa-label" for="qaInput">직접 질문하기</label>' +
      '<textarea id="qaInput" class="qa-input" rows="2" placeholder="예: 이 금리 인상이 우리 회사 조달 비용에 어떤 영향을 주나요?"></textarea>' +
      '<div class="qa-actions">' +
      '<button type="button" class="qa-copy" id="qaCopy">📋 질문 복사해서 피클에게 묻기</button>' +
      '<span class="qa-hint">복사한 질문을 피클 채팅창에 붙여넣어 주세요.</span>' +
      "</div></div></section>";
  }

  var toastTimer = null;
  function toast(msg) {
    var el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.className = "toast show";
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.className = "toast";
      setTimeout(function () { if (el.className === "toast") el.textContent = ""; }, 400);
    }, 2800);
  }
  function copyText(text, done) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () { fallbackCopy(text, done); });
    } else { fallbackCopy(text, done); }
  }
  function fallbackCopy(text, done) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    if (ta.setSelectionRange) ta.setSelectionRange(0, text.length);
    try { document.execCommand("copy"); done(); }
    catch (e) { toast("복사가 안 됐어요. 질문을 직접 선택해 주세요."); }
    document.body.removeChild(ta);
  }
  function wireArticle(id) {
    var a = art(id);
    if (!a) return;
    Array.prototype.forEach.call(document.querySelectorAll(".qa-item"), function (item) {
      var btn = item.querySelector(".qa-q"), ans = item.querySelector(".qa-a");
      btn.addEventListener("click", function () {
        var open = ans.hasAttribute("hidden");
        if (open) ans.removeAttribute("hidden"); else ans.setAttribute("hidden", "");
        btn.setAttribute("aria-expanded", open ? "true" : "false");
        item.classList.toggle("open", open);
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll(".qa-mini"), function (b) {
      b.addEventListener("click", function (e) {
        e.stopPropagation();
        var q = a.qa[+b.getAttribute("data-q")].q;
        copyText("[모닝인사이트 · " + a.title + "] " + q, function () {
          toast("복사됐어요! 피클 채팅창에 붙여넣어 주세요");
        });
      });
    });
    var input = $("qaInput"), copyBtn = $("qaCopy");
    if (copyBtn) copyBtn.addEventListener("click", function () {
      var q = (input && input.value ? input.value : "").replace(/\s+/g, " ").trim();
      if (!q) {
        toast("질문을 먼저 적어 주세요.");
        if (input) input.focus();
        return;
      }
      copyText("[모닝인사이트 · " + a.title + "] " + q, function () {
        toast("복사됐어요! 피클 채팅창에 붙여넣어 주세요");
      });
    });
  }

  /* ── 시각화 지표 ────────────────────────────────────── */
  function viewCharts() {
    var blocks = DATA.articles.map(function (a) {
      return '<div class="chart-item"><h3>' + a.title + "</h3><p>" + a.chart.caption + "</p>" +
        '<figure><img src="' + a.chart.src + '" alt="' + a.chart.alt + '" loading="lazy"></figure>' +
        '<a class="open" href="#/article/' + a.id + '">이 기사 읽기 →</a></div>';
    }).join("");
    return '<div class="sec-head"><span class="no">02</span><h2>시각화 지표</h2>' +
      '<span class="aside">고해상도 PNG · 200 DPI</span></div>' + blocks;
  }

  /* ── 팟캐스트 ───────────────────────────────────────── */
  function durKo(d) {
    var p = String(d || "").split(":");
    return p.length === 2 ? p[0] + "분 " + parseInt(p[1], 10) + "초" : (d || "");
  }
  function fmtTime(sec) {
    var s = Math.max(0, Math.round(sec || 0));
    return Math.floor(s / 60) + ":" + ("0" + (s % 60)).slice(-2);
  }
  function podFormat() {
    var p = DATA.podcast;
    var who = (p.hosts && p.hosts.length ? p.hosts.length + "인 대화" : "팟캐스트");
    return who + (p.parts ? " · " + p.parts + "개 파트" : "");
  }
  function viewPodcast() {
    var p = DATA.podcast;
    var hosts = p.hostsLabel || p.hosts.map(function (h) { return h.name + "(" + h.role + ")"; }).join(" · ");
    var take = p.takeaways.map(function (t) { return "<li>" + t + "</li>"; }).join("");
    var hasTimes = p.script.some(function (c) { return typeof c.start === "number"; });

    var chapters = p.script.map(function (c, i) {
      if (!hasTimes) {
        return '<div class="chap-btn flat"><span class="ch-no">' + c.label + '</span>' +
          '<span class="ch-body"><span class="ch-topic">' + c.topic + "</span>" +
          '<span class="ch-desc">' + c.desc + "</span></span></div>";
      }
      return '<button type="button" class="chap-btn' + (i === 0 ? " on" : "") +
        '" data-start="' + c.start + '" data-chap="' + i + '">' +
        '<span class="ch-no">' + c.label + '</span>' +
        '<span class="ch-body"><span class="ch-topic">' + c.topic + "</span>" +
        '<span class="ch-desc">' + c.desc + "</span></span>" +
        '<span class="ch-time">' + fmtTime(c.start) + "</span></button>";
    }).join("");

    var extLink = p.link && p.link.url ? '<a class="pod-link" href="' + p.link.url + '" target="_blank" rel="noopener">' +
      '<span class="pl-kick">' + (p.link.kick || "NotebookLM 오디오 오버뷰") + "</span>" +
      '<span class="pl-title">' + p.link.label + ' <span class="pl-arrow">↗</span></span>' +
      (p.link.sub ? '<span class="pl-sub">' + p.link.sub + "</span>" : "") + "</a>" : "";

    var script = p.script.some(function (c) { return c.lines && c.lines.length; }) ? p.script.map(function (c, i) {
      var lines = (c.lines || []).map(function (l) {
        var cls = l.who === "민지" ? "mj" : (l.who === "현우" ? "hw" : "jh");
        return '<div class="line"><div class="who ' + cls + '">' + l.who + "</div><p>" + l.text + "</p></div>";
      }).join("");
      return '<div class="chap" id="chap-' + i + '">' +
        '<div class="chap-head"><span class="ch-no">' + c.label + "</span>" +
        "<h4>" + c.topic + "</h4>" +
        '<span class="ch-time">' + (typeof c.start === "number" ? fmtTime(c.start) + " – " + fmtTime(c.end) : "") + "</span></div>" +
        '<p class="chap-desc">' + c.desc + "</p>" + lines + "</div>";
    }).join("") : "";

    return '<div class="narrow"><div class="pod-head"><div class="kick"><span class="emoji">🎙️</span> ' +
      podFormat() + " · " + durKo(p.duration) + "</div>" +
      "<h1>" + p.title + "</h1>" +
      '<p class="pod-hosts">' + hosts + "</p></div>" +
      '<div class="pod-player">' + (p.audio ? '<audio id="podAudio" controls preload="metadata" src="' + p.audio + '"></audio>' +
        '<div class="speeds"><span class="lbl">재생 속도</span>' +
        '<button data-rate="1" class="on">1.0x</button>' +
        '<button data-rate="1.25">1.25x</button>' +
        '<button data-rate="1.5">1.5x</button></div>' : '') +
        '<div class="chapters"><div class="chapters-h">' + (hasTimes ? "파트별로 듣기" : (p.chaptersLabel || "오늘 다룬 주제")) + "</div>" + chapters + "</div></div>" +
      extLink +
      '<p class="en-lead">' + p.lead + "</p>" +
      '<div class="pod-take"><h4>고객사에 쓸 수 있는 네 문장</h4><ul>' + take + "</ul></div>" +
      (script ? '<div class="script"><h4>전체 대본 · 파트별</h4>' + script + "</div>" : (p.note ? '<p class="note">' + p.note + "</p>" : "")) +
      '<p class="src">' + p.source + "</p></div>";
  }
  function wirePodcast() {
    var audio = $("podAudio");
    if (!audio) return;
    var btns = document.querySelectorAll(".speeds button");
    Array.prototype.forEach.call(btns, function (b) {
      b.addEventListener("click", function () {
        audio.playbackRate = parseFloat(b.getAttribute("data-rate"));
        Array.prototype.forEach.call(btns, function (x) { x.classList.remove("on"); });
        b.classList.add("on");
      });
    });

    var chapBtns = document.querySelectorAll(".chap-btn[data-start]");
    var chaps = document.querySelectorAll(".chap");
    var current = -1;
    function mark(i) {
      if (i === current) return;
      current = i;
      Array.prototype.forEach.call(chapBtns, function (x, xi) { x.classList.toggle("on", xi === i); });
      Array.prototype.forEach.call(chaps, function (c, ci) { c.classList.toggle("now", ci === i); });
    }
    Array.prototype.forEach.call(chapBtns, function (b) {
      b.addEventListener("click", function () {
        var t = parseFloat(b.getAttribute("data-start")) || 0;
        try { audio.currentTime = t; } catch (e) {}
        var pr = audio.play();
        if (pr && pr.catch) pr.catch(function () {});
        mark(+b.getAttribute("data-chap"));
      });
    });
    if (!chapBtns.length) return;
    audio.addEventListener("timeupdate", function () {
      var t = audio.currentTime, idx = 0;
      DATA.podcast.script.forEach(function (c, i) { if (typeof c.start === "number" && t >= c.start) idx = i; });
      mark(idx);
    });
  }

  /* ── ENGLISH ────────────────────────────────────────── */
  function em(s) {
    return String(s).replace(/\*([^*]+)\*/g, "<i>$1</i>");
  }
  function viewEnglish() {
    var e = DATA.english;
    var paras = e.blocks.map(function (b, i) {
      if (b.t === "h") {
        return '<h5 class="en-sub">' + b.en + '<span class="ko-sub">' + b.ko + "</span></h5>";
      }
      return '<div class="en-para" data-i="' + i + '">' +
        '<div class="en">' + b.en + "</div>" +
        '<button type="button" class="ko-toggle" aria-expanded="false">해석 보기</button>' +
        '<div class="ko" hidden>' + (b.ko || "") + "</div></div>";
    }).join("");

    var full = e.blocks.map(function (b) {
      if (b.t === "h") return '<h5 class="en-sub">' + b.en + "</h5>";
      return "<p>" + b.en + "</p>";
    }).join("");

    var words = '<table class="words"><thead><tr><th>단어</th><th>발음·품사</th><th>뜻</th></tr></thead><tbody>' +
      e.words.map(function (w) {
        return "<tr><td>" + w[0] + "</td><td>" + w[1] + "</td><td>" + w[2] +
          '<span class="ex">' + w[3] + "</span></td></tr>";
      }).join("") + "</tbody></table>";

    var idioms = '<ul class="idioms">' + e.idioms.map(function (d) {
      return "<li><b>" + d[0] + "</b> — " + d[1] +
        '<span class="ex"> ' + d[2] + "</span></li>";
    }).join("") + "</ul>";

    var grammar = e.grammar.map(function (g) {
      return '<div class="grammar-item"><div class="sent">' + g.sent + "</div><ul>" +
        g.points.map(function (p) { return "<li>" + em(p) + "</li>"; }).join("") + "</ul></div>";
    }).join("");

    var quiz = e.quiz.map(function (q, qi) {
      var opts = q.options.map(function (o, oi) {
        return '<button type="button" data-q="' + qi + '" data-o="' + oi + '">' +
          String.fromCharCode(97 + oi) + ") " + o + "</button>";
      }).join("");
      return '<div class="quiz-item" data-idx="' + qi + '"><div class="q">Q' + (qi + 1) + ". " + q.q + "</div>" +
        '<div class="opts">' + opts + "</div>" +
        '<div class="fb">' + q.explain + "</div></div>";
    }).join("");

    var nPara = e.blocks.filter(function (b) { return b.t !== "h"; }).length;

    return '<div class="narrow"><div class="en-head"><div class="kick"><span class="emoji">🇺🇸</span> ' + e.source + "</div>" +
      "<h1>" + e.headline + "</h1>" +
      '<p class="en-ko-head">' + e.koHeadline + "</p>" +
      '<p class="en-meta">By ' + e.author + " · " + e.published +
        ' · <a href="' + e.originalUrl + '" target="_blank" rel="noopener">원문 링크 ↗</a></p>' +
      '<p class="en-lead">' + e.lead + "</p></div>" +

      '<div class="en-block"><div class="en-toolbar"><h4>원문 전문 · ' + nPara + "문단</h4>" +
        '<div class="en-tools">' +
        '<button type="button" id="ftBtn" class="en-tool">원문 전체 보기</button>' +
        '<button type="button" id="koAllBtn" class="en-tool">한국어 해석 모두 보기</button>' +
        "</div></div>" +
        '<div class="fulltext" id="fulltext" hidden><div class="ft-label">' + e.outlet + " · " + e.published +
          ' · 전문</div><h2 class="ft-head">' + e.headline + "</h2>" + full + "</div>" +
        '<div class="paras">' + paras + "</div></div>" +

      '<div class="en-block"><h4>핵심 단어 8개</h4>' + words + "</div>" +
      '<div class="en-block"><h4>비즈니스 숙어·구동사 6개</h4>' + idioms + "</div>" +
      '<div class="en-block"><h4>구문 분석</h4>' + grammar + "</div>" +
      '<div class="en-block"><h4>확인 퀴즈 3문항</h4>' + quiz +
        '<div class="quiz-score" id="quizScore"></div></div>' +
      '<p class="src">' + e.credit + "</p></div>";
  }
  function wireEnglish() {
    var ft = $("fulltext"), ftBtn = $("ftBtn"), koAll = $("koAllBtn");
    if (ftBtn) ftBtn.addEventListener("click", function () {
      var open = ft.hasAttribute("hidden");
      if (open) ft.removeAttribute("hidden"); else ft.setAttribute("hidden", "");
      ftBtn.classList.toggle("on", open);
      ftBtn.textContent = open ? "원문 전체 접기" : "원문 전체 보기";
    });
    if (koAll) koAll.addEventListener("click", function () {
      var on = koAll.classList.toggle("on");
      Array.prototype.forEach.call(document.querySelectorAll(".en-para"), function (p) {
        var ko = p.querySelector(".ko"), tg = p.querySelector(".ko-toggle");
        if (on) { ko.removeAttribute("hidden"); tg.textContent = "해석 접기"; tg.setAttribute("aria-expanded", "true"); p.classList.add("ko-on"); }
        else { ko.setAttribute("hidden", ""); tg.textContent = "해석 보기"; tg.setAttribute("aria-expanded", "false"); p.classList.remove("ko-on"); }
      });
      koAll.textContent = on ? "한국어 해석 모두 접기" : "한국어 해석 모두 보기";
    });
    Array.prototype.forEach.call(document.querySelectorAll(".ko-toggle"), function (btn) {
      btn.addEventListener("click", function () {
        var p = btn.parentNode, ko = p.querySelector(".ko");
        var open = ko.hasAttribute("hidden");
        if (open) ko.removeAttribute("hidden"); else ko.setAttribute("hidden", "");
        btn.textContent = open ? "해석 접기" : "해석 보기";
        btn.setAttribute("aria-expanded", open ? "true" : "false");
        p.classList.toggle("ko-on", open);
      });
    });
  }
  function wireQuiz() {
    var answered = {}, score = 0;
    var quiz = DATA.english.quiz;
    Array.prototype.forEach.call(document.querySelectorAll(".quiz-item button"), function (btn) {
      btn.addEventListener("click", function () {
        var qi = +btn.getAttribute("data-q"), oi = +btn.getAttribute("data-o");
        if (answered[qi]) return;
        answered[qi] = true;
        var wrap = btn.closest(".quiz-item");
        var ok = oi === quiz[qi].answer;
        if (ok) score++;
        Array.prototype.forEach.call(wrap.querySelectorAll("button"), function (b) {
          var bo = +b.getAttribute("data-o");
          if (bo === quiz[qi].answer) b.classList.add("ok");
          else if (bo === oi) b.classList.add("no");
        });
        wrap.querySelector(".fb").classList.add("show");
        var el = $("quizScore");
        var n = Object.keys(answered).length;
        el.textContent = n < quiz.length ? n + "문항 완료 · 정답 " + score
          : "3문항 모두 완료 · 정답 " + score + " / " + quiz.length;
      });
    });
  }

  /* ── 시작 ───────────────────────────────────────────── */
  function start(data) {
    DATA = data;
    $("ticker").innerHTML = tickerHTML();
    if (data.today) $("mhRight").textContent = data.today;
    showApp();
    if (!location.hash) location.hash = "#/home";
    route();
  }

  function boot() {
    loadDates().then(function () {
      CUR = pickDate();
      SRC = "data/" + CUR + ".enc.json";
      STORE_KEY = "mi_key_" + CUR;
      encDoc = null;
      buildSelect();
      applyDateMeta();
      var saved = store.get();
      if (!saved) { showLock(""); return; }
      loadDoc().then(function (doc) {
        return crypto.subtle.importKey("raw", b64ToBytes(saved), { name: "AES-GCM" }, true, ["decrypt"])
          .then(function (key) {
            sessionKey = key;
            return decryptWith(key, doc).then(function (data) { start(data); });
          });
      }).catch(function () {
        store.clear();
        showLock("기억해 둔 잠금이 만료됐어요. 비밀번호를 다시 입력해 주세요.");
      });
    });
  }

  if (!("crypto" in window) || !crypto.subtle) {
    showLock("이 브라우저에서는 암호화를 쓸 수 없어요. 최신 브라우저로 열어 주세요.");
    $("lockSubmit").disabled = true;
    return;
  }
  boot();
})();

/* ══════════════════════════════════════════════════════════
   차트 확대 보기 (라이트박스) — 탭하면 전체화면, 두 손가락 확대
   ══════════════════════════════════════════════════════════ */
(function () {
  "use strict";
  var lb = document.getElementById("lightbox");
  if (!lb) return;
  var stage = document.getElementById("lbStage");
  var img = document.getElementById("lbImg");
  var closeBtn = document.getElementById("lbClose");
  var view = document.getElementById("view");

  var scale = 1, tx = 0, ty = 0;
  var startScale = 1, startTx = 0, startTy = 0, startDist = 0, startMid = null;
  var dragFrom = null, baseTx = 0, baseTy = 0;
  var pts = {};
  var lastTap = 0, lastTapPos = null;
  var isOpen = false;

  function apply() {
    img.style.transform = "translate3d(" + tx + "px," + ty + "px,0) scale(" + scale + ")";
    img.style.cursor = scale > 1.01 ? "grab" : "zoom-in";
  }
  function stageCenter() {
    var r = stage.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  function dist(a, b) {
    return Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));
  }
  function clampPan() {
    var w = img.clientWidth || 1, h = img.clientHeight || 1;
    var mx = (w * scale - w) / 2 + 8;
    var my = (h * scale - h) / 2 + 8;
    tx = Math.max(-mx, Math.min(mx, tx));
    ty = Math.max(-my, Math.min(my, ty));
  }
  function resetZoom() {
    scale = 1; tx = 0; ty = 0;
    img.style.transition = "transform .18s ease-out";
    apply();
    setTimeout(function () { img.style.transition = ""; }, 200);
  }
  function zoomAt(x, y, target) {
    var c = stageCenter();
    var qx = (x - c.x - tx) / scale;
    var qy = (y - c.y - ty) / scale;
    scale = target;
    tx = x - c.x - qx * scale;
    ty = y - c.y - qy * scale;
    clampPan();
    apply();
  }
  function toggleZoom(x, y) {
    img.style.transition = "transform .2s ease-out";
    if (scale > 1.01) { scale = 1; tx = 0; ty = 0; apply(); }
    else zoomAt(x, y, 2.6);
    setTimeout(function () { img.style.transition = ""; }, 220);
  }

  function open(src, alt) {
    img.src = src;
    img.alt = alt || "";
    scale = 1; tx = 0; ty = 0;
    apply();
    lb.hidden = false;
    lb.setAttribute("aria-hidden", "false");
    document.documentElement.classList.add("lb-open");
    isOpen = true;
    try { closeBtn.focus({ preventScroll: true }); } catch (e) {}
  }
  function close() {
    if (!isOpen) return;
    isOpen = false;
    lb.hidden = true;
    lb.setAttribute("aria-hidden", "true");
    document.documentElement.classList.remove("lb-open");
    img.removeAttribute("src");
    pts = {}; startDist = 0; dragFrom = null;
  }

  /* 본문 안의 차트 이미지 클릭 가로채기 (앵커 이동보다 먼저) */
  document.addEventListener("click", function (e) {
    var t = e.target;
    if (!t || t.tagName !== "IMG" || !view || !view.contains(t)) return;
    if (!t.closest || !t.closest("figure")) return;
    e.preventDefault();
    e.stopPropagation();
    open(t.getAttribute("src"), t.getAttribute("alt"));
  }, true);

  closeBtn.addEventListener("click", function (e) { e.stopPropagation(); close(); });
  lb.addEventListener("click", function (e) {
    if (e.target === lb || e.target === stage) close();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && isOpen) close();
  });

  /* 포인터: 한 손가락 = 이동(확대 시), 두 손가락 = 확대/축소 */
  stage.addEventListener("pointerdown", function (e) {
    if (e.target === closeBtn) return;
    try { stage.setPointerCapture(e.pointerId); } catch (err) {}
    pts[e.pointerId] = { x: e.clientX, y: e.clientY };
    var ids = Object.keys(pts);
    if (ids.length === 1) {
      dragFrom = { x: e.clientX, y: e.clientY };
      baseTx = tx; baseTy = ty;
      var now = Date.now();
      if (lastTap && now - lastTap < 320 && lastTapPos &&
          dist(lastTapPos, { x: e.clientX, y: e.clientY }) < 32) {
        toggleZoom(e.clientX, e.clientY);
        lastTap = 0; lastTapPos = null;
      } else {
        lastTap = now; lastTapPos = { x: e.clientX, y: e.clientY };
      }
    } else if (ids.length === 2) {
      var p = ids.map(function (id) { return pts[id]; });
      startDist = dist(p[0], p[1]);
      startMid = { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 };
      startScale = scale; startTx = tx; startTy = ty;
    }
  });

  stage.addEventListener("pointermove", function (e) {
    if (!pts[e.pointerId]) return;
    pts[e.pointerId] = { x: e.clientX, y: e.clientY };
    var ids = Object.keys(pts);
    if (ids.length >= 2 && startDist) {
      var p = ids.slice(0, 2).map(function (id) { return pts[id]; });
      var d = dist(p[0], p[1]);
      var mid = { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 };
      var ns = Math.min(5, Math.max(1, startScale * (d / startDist)));
      var c = stageCenter();
      var qx = (startMid.x - c.x - startTx) / startScale;
      var qy = (startMid.y - c.y - startTy) / startScale;
      scale = ns;
      tx = mid.x - c.x - qx * scale;
      ty = mid.y - c.y - qy * scale;
      clampPan();
      apply();
    } else if (ids.length === 1 && dragFrom && scale > 1.01) {
      tx = baseTx + (e.clientX - dragFrom.x);
      ty = baseTy + (e.clientY - dragFrom.y);
      clampPan();
      apply();
    }
  });

  function release(e) {
    delete pts[e.pointerId];
    var ids = Object.keys(pts);
    if (ids.length < 2) startDist = 0;
    if (ids.length === 1) {
      dragFrom = { x: pts[ids[0]].x, y: pts[ids[0]].y };
      baseTx = tx; baseTy = ty;
    } else if (ids.length === 0) {
      dragFrom = null;
    }
  }
  stage.addEventListener("pointerup", release);
  stage.addEventListener("pointercancel", release);
  stage.addEventListener("pointerleave", function (e) {
    if (e.pointerType === "mouse") release(e);
  });

  /* 데스크톱 휠 확대 */
  lb.addEventListener("wheel", function (e) {
    if (!isOpen) return;
    e.preventDefault();
    var ns = Math.min(5, Math.max(1, scale * (e.deltaY < 0 ? 1.14 : 0.88)));
    if (ns === scale) return;
    zoomAt(e.clientX, e.clientY, ns);
  }, { passive: false });
})();
