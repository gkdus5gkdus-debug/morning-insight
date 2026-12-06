/* ══════════════════════════════════════════════════════════
   MOTIF — 앱 셸
   · PIN은 한 번만. 각 모듈의 복호화 키를 미리 만들어 두고,
     모듈 페이지(/ , /diet/, /english/, /budget/)는 원래 하던 대로
     localStorage의 키를 읽어 스스로 열린다.
   · 새 발행일이 생겨 키가 없으면, 기억해 둔 PIN으로 조용히 다시 만든다.
   ══════════════════════════════════════════════════════════ */
(function () {
  "use strict";

  var KS = {
    sess: "hy.app.v1",
    tab: "hy.tab.v1",
    verify: "hy.verify.v1",
    installX: "hy.install.x",
    diet: "diet_key_v1",
    english: "en.key.v1",
    budget: "budget_key_v1",
    career: "career_key_v1"
  };
  var MI_PREFIX = "mi_key_";
  var TTL = 365 * 24 * 60 * 60 * 1000;   /* 1년. 쓰는 동안에는 계속 이어짐 */
  var TABS = ["insight", "diet", "english", "budget", "career"];

  var $ = function (id) { return document.getElementById(id); };
  var bootEl = $("boot"), bootNote = $("bootNote");
  var lockEl = $("lock"), appEl = $("app");
  var lockForm = $("lockForm"), passInput = $("passInput"), lockSubmit = $("lockSubmit");
  var lockErr = $("lockErr"), lockLead = $("lockLead");
  var tabbar = $("tabbar"), stage = $("stage");

  /* ── 저장소 ─────────────────────────────────────────────── */
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} },
    keys: function () {
      var out = [];
      try { for (var i = 0; i < localStorage.length; i++) out.push(localStorage.key(i)); } catch (e) {}
      return out;
    }
  };

  /* ── 바이트/암호 ────────────────────────────────────────── */
  function b64ToBytes(b64) {
    var bin = atob(b64), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function bytesToB64(bytes) {
    var arr = new Uint8Array(bytes), bin = "";
    for (var i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
    return btoa(bin);
  }
  function deriveKey(pin, doc) {
    var enc = new TextEncoder();
    return crypto.subtle.importKey("raw", enc.encode(pin), { name: "PBKDF2" }, false, ["deriveKey"])
      .then(function (base) {
        return crypto.subtle.deriveKey(
          { name: "PBKDF2", salt: b64ToBytes(doc.kdf.salt), iterations: doc.kdf.iter, hash: "SHA-256" },
          base, { name: "AES-GCM", length: 256 }, true, ["decrypt"]
        );
      });
  }
  function tryDecrypt(key, doc) {
    return crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64ToBytes(doc.cipher.iv),
        additionalData: new TextEncoder().encode(doc.cipher.aad || "") },
      key, b64ToBytes(doc.ct)
    ).then(function () { return true; }).catch(function () { return false; });
  }
  function getJSON(url) {
    return fetch(url, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }

  /* ── 세션(PIN 기억) ─────────────────────────────────────── */
  var MASK = [0x5a, 0x1c, 0x7e, 0x33, 0x91, 0x0d, 0xc4, 0x28];
  function obf(s) {
    var out = "";
    for (var i = 0; i < s.length; i++) out += String.fromCharCode(s.charCodeAt(i) ^ MASK[i % MASK.length]);
    try { return btoa(out); } catch (e) { return ""; }
  }
  function deobf(b) {
    if (!b) return "";
    try {
      var s = atob(b), out = "";
      for (var i = 0; i < s.length; i++) out += String.fromCharCode(s.charCodeAt(i) ^ MASK[i % MASK.length]);
      return out;
    } catch (e) { return ""; }
  }
  function readSession() {
    var raw = store.get(KS.sess);
    if (!raw) return null;
    try {
      var o = JSON.parse(raw);
      if (!o || !o.exp || o.exp < Date.now()) { clearKeys(); return null; }
      /* v1은 4자리 PIN 시절 세션 — 비밀번호가 바뀌었으니 한 번 다시 받는다 */
      if (o.v !== 2) { clearKeys(); return null; }
      return o;
    } catch (e) { return null; }
  }
  function writeSession(pin) {
    store.set(KS.sess, JSON.stringify({ v: 2, pin: obf(pin), ts: Date.now(), exp: Date.now() + TTL }));
  }
  function clearKeys() {
    store.del(KS.sess);
    store.del(KS.diet);
    store.del(KS.english);
    store.del(KS.budget);
    store.del(KS.career);
    store.keys().forEach(function (k) {
      if (k && k.indexOf(MI_PREFIX) === 0) store.del(k);
    });
  }

  /* ── 열쇠 계획 ──────────────────────────────────────────── */
  function existingMiKeys() {
    return store.keys().filter(function (k) { return k && k.indexOf(MI_PREFIX) === 0; })
      .map(function (k) { return { key: k, url: null }; });
  }
  function plan() {
    return getJSON("../data/dates.json").then(function (j) {
      var ds = (j && j.dates) ? j.dates.map(function (x) { return x.d; }) : [];
      if (!ds.length) return existingMiKeys();
      return ds.map(function (d) {
        return { key: MI_PREFIX + d, url: "../data/" + d + ".enc.json" };
      });
    }).catch(function () { return existingMiKeys(); }).then(function (mi) {
      return mi.concat([
        { key: KS.diet, url: "../diet/data.enc.json" },
        { key: KS.english, url: "../english/data.enc.json" },
        { key: KS.budget, url: "../budget/data.enc.json" },
        { key: KS.career, url: "../career/data.enc.json" }
      ]);
    });
  }

  function fetchDoc(it) {
    if (!it.url) return Promise.resolve(null);
    return getJSON(it.url).catch(function () { return null; });
  }
  function importRaw(b64) {
    return crypto.subtle.importKey("raw", b64ToBytes(b64), { name: "AES-GCM" }, false, ["decrypt"]);
  }
  function rederive(it, doc, pin) {
    return deriveKey(pin, doc).then(function (k) {
      return tryDecrypt(k, doc).then(function (ok) { return ok ? storeKey(it, k) : null; });
    });
  }

  /* 저장된 키가 지금 문서에 그대로 통하는지 확인하고, 안 되면 조용히 다시 만든다.
     (같은 날 다시 빌드해도 salt가 바뀌어 예전 키가 무효가 된다)
     → 다시 만든 키 목록을 돌려준다. 화면은 그 키를 쓰는 탭이 잠겨 있으면 새로 불러온다.
     휴대폰에서 PBKDF2가 한꺼번에 돌지 않도록 문서를 하나씩 차례로 확인한다. */
  function verifyAll(pin) {
    var updated = [];
    function checkOne(it) {
      var stored = store.get(it.key);
      return fetchDoc(it).then(function (doc) {
        if (!doc) return false;
        if (!stored) return rederive(it, doc, pin).then(function (ok) { return !!ok; });
        return importRaw(stored)
          .then(function (k) { return tryDecrypt(k, doc); })
          .catch(function () { return false; })
          .then(function (ok) {
            if (ok) return false;
            return rederive(it, doc, pin).then(function (ok2) { return !!ok2; });
          });
      }).catch(function () { return false; });
    }
    return plan().then(function (items) {
      var list = items.filter(function (it) { return it.url; });
      var i = 0;
      function step() {
        if (i >= list.length) return null;
        var it = list[i++];
        return checkOne(it).then(function (changed) {
          if (changed) updated.push(it.key);
          return step();
        });
      }
      return step().then(function () { return updated; });
    });
  }
  function storeKey(it, key) {
    return crypto.subtle.exportKey("raw", key).then(function (raw) {
      store.set(it.key, bytesToB64(raw));
      return !!store.get(it.key);
    });
  }

  /* 없어진 키를 PIN으로 다시 채운다. force면 키가 다 있어도 PIN을 확인한다.
     각 문서는 자기 PIN에서 나온 키로만 풀리는지 확인한 뒤 저장한다. */
  function prepare(pin, force) {
    return plan().then(function (items) {
      var missing = items.filter(function (it) { return it.url && !store.get(it.key); });
      if (!missing.length && !force) return { ok: true };
      if (!pin) return { ok: false, badPin: false };
      var targets = missing.length ? missing : items.filter(function (it) {
        return it.key === KS.diet && it.url;
      });
      if (!targets.length) targets = items.filter(function (it) { return it.url; }).slice(0, 1);

      var done = 0, good = 0, bad = 0;
      return Promise.all(targets.map(function (it) {
        return fetchDoc(it).then(function (doc) {
          if (!doc) return null;
          return deriveKey(pin, doc).then(function (k) {
            return tryDecrypt(k, doc).then(function (ok) {
              done++;
              if (!ok) { bad++; return null; }
              good++;
              if (missing.indexOf(it) >= 0) return storeKey(it, k);
              return null;
            });
          });
        }).catch(function () { return null; });
      })).then(function () {
        /* 서버에서 문서를 하나도 못 받았으면 PIN 탓이 아니다 */
        if (!done) return { ok: false, badPin: false };
        return { ok: good > 0 && bad === 0, badPin: bad > 0 };
      });
    });
  }

  /* ── 화면 ───────────────────────────────────────────────── */
  function showBoot(note) {
    bootEl.hidden = false; lockEl.hidden = true; appEl.hidden = true;
    if (note) bootNote.textContent = note;
  }
  function showLock(msg) {
    bootEl.hidden = true; appEl.hidden = true; lockEl.hidden = false;
    lockErr.textContent = msg || "";
    lockLead.textContent = "비밀번호를 입력해 주세요";
    passInput.value = "";
    busy = false;
    lockSubmit.disabled = false;
    setTimeout(function () { try { passInput.focus(); } catch (e) {} }, 80);
  }
  function openApp() {
    bootEl.hidden = true; lockEl.hidden = true; appEl.hidden = false;
    var t = (location.hash || "").replace(/^#\/?/, "");
    activate(TABS.indexOf(t) >= 0 ? t : (store.get(KS.tab) || "insight"), false);
    checkInstallUI();
  }

  /* ── 탭 ────────────────────────────────────────────────── */
  var curTab = "";
  function activate(id, save) {
    if (TABS.indexOf(id) < 0) id = "insight";
    Array.prototype.forEach.call(tabbar.querySelectorAll(".tab"), function (b) {
      b.classList.toggle("on", b.getAttribute("data-tab") === id);
    });
    Array.prototype.forEach.call(stage.querySelectorAll(".pane"), function (p) {
      var on = p.getAttribute("data-id") === id;
      p.classList.toggle("on", on);
      if (on) ensureFrame(p);
    });
    if (save !== false) {
      store.set(KS.tab, id);
      try { history.replaceState(null, "", "#" + id); } catch (e) {}
    }
    curTab = id;
  }
  function ensureFrame(pane) {
    var f = pane.querySelector("iframe");
    if (!f.getAttribute("src")) f.src = f.getAttribute("data-src");
    else tweakFrame(f);
    scheduleHeal(pane);
  }
  /* 잠금 화면이 뜨는지 다시 확인할 시각들.
     모바일에서 네트워크가 느리면 1.1초·2.6초 두 번만 보던 예전 방식은
     늦게 뜬 잠금 화면을 그대로 놓쳤다. */
  var HEAL_AT = [900, 1100, 2600, 5000, 9000, 15000];
  function scheduleHeal(pane) {
    HEAL_AT.forEach(function (ms) {
      setTimeout(function () { try { healIfLocked(pane); } catch (e) {} }, ms);
    });
  }

  /* ── 모듈이 잠겨 있으면 그 자리에서 고친다 ─────────────── */
  var healing = {}, healCount = {}, healTotal = {}, reloads = {}, watched = {};
  var MAX_HEAL = 4;    /* 프레임을 새로 불러온 뒤 다시 시도할 수 있는 횟수 */
  var MAX_TOTAL = 10;  /* 앱을 여는 동안 통틀어 시도 횟수 (새로고침 반복 방지) */
  var MAX_RELOAD = 2;  /* 키는 멀쩡한데 모듈만 잠겨 있을 때 새로고침할 횟수 */
  function moduleItem(id, f) {
    if (id === "diet") return Promise.resolve({ key: KS.diet, url: "../diet/data.enc.json" });
    if (id === "english") return Promise.resolve({ key: KS.english, url: "../english/data.enc.json" });
    if (id === "budget") return Promise.resolve({ key: KS.budget, url: "../budget/data.enc.json" });
    if (id === "career") return Promise.resolve({ key: KS.career, url: "../career/data.enc.json" });
    var d = "";
    try { d = (new URL(f.contentWindow.location.href)).searchParams.get("d") || ""; } catch (e) {}
    if (d) return Promise.resolve({ key: MI_PREFIX + d, url: "../data/" + d + ".enc.json" });
    return getJSON("../data/dates.json").then(function (j) {
      var ds = ((j && j.dates) || []).map(function (x) { return x.d; }).sort();
      if (!ds.length) return null;
      var last = ds[ds.length - 1];
      return { key: MI_PREFIX + last, url: "../data/" + last + ".enc.json" };
    }).catch(function () { return null; });
  }
  function frameLocked(f) {
    var d = null;
    try { d = f.contentDocument; } catch (e) { return false; }
    if (!d) return false;
    var lock = d.getElementById("lock");
    if (!lock) return false;
    return !lock.hidden && lock.style.display !== "none";
  }

  /* 잠금 화면이 보이는 프레임을 살린다.
     · 저장된 키가 지금 문서에 그대로 통하면(복호화 성공) 모듈이 아직 여는 중이니 건드리지 않고,
       그래도 두 번째 확인에서도 잠겨 있으면 프레임만 새로 불러온다.
     · 키가 낡았으면 기억해 둔 PIN으로 다시 만들어 넣고 프레임을 새로 불러온다. */
  function healIfLocked(pane, opts) {
    opts = opts || {};
    var id = pane.getAttribute("data-id");
    var f = pane.querySelector("iframe");
    if (!f || !f.getAttribute("src")) return;
    if (!frameLocked(f)) return;
    if (healing[id]) return;
    var tries = healCount[id] || 0;
    var total = healTotal[id] || 0;
    if (total >= MAX_TOTAL) return;
    if (!opts.force && tries >= MAX_HEAL) return;
    var sess = readSession();
    var pin = sess ? deobf(sess.pin) : "";
    if (!pin) return;
    healing[id] = true;
    healCount[id] = tries + 1;
    healTotal[id] = total + 1;
    var done = function () { healing[id] = false; };
    var reload = function () {
      try { f.contentWindow.location.reload(); } catch (e) {}
      setTimeout(done, 1600);
    };
    var keepKey = function (it, k) {
      /* 모듈이 자기 실패 처리로 방금 넣은 키를 지우는 경우가 있어 한 번 더 채워 둔다.
         그 사이 사용자가 잠갔으면(세션 없음) 건드리지 않는다. */
      setTimeout(function () {
        var s = readSession();
        if (!s || deobf(s.pin) !== pin) return;
        if (!store.get(it.key)) storeKey(it, k).catch(function () {});
      }, 500);
      setTimeout(function () {
        var s = readSession();
        if (!s || deobf(s.pin) !== pin) return;
        if (!store.get(it.key)) storeKey(it, k).catch(function () {});
      }, 1600);
    };
    moduleItem(id, f).then(function (it) {
      if (!it || !it.url) { done(); return; }
      return fetchDoc(it).then(function (doc) {
        if (!doc) { done(); return; }
        var stored = store.get(it.key);
        var checkStored = stored
          ? importRaw(stored).then(function (k) { return tryDecrypt(k, doc); }).catch(function () { return false; })
          : Promise.resolve(false);
        return checkStored.then(function (okNow) {
          if (okNow) {
            /* 키는 지금 문서에 통한다 — 모듈이 키보다 먼저 떠서 잠긴 경우만 새로고침한다 */
            var rl = reloads[id] || 0;
            if (tries > 0 && rl < MAX_RELOAD) { reloads[id] = rl + 1; reload(); } else done();
            return null;
          }
          return deriveKey(pin, doc).then(function (k) {
            return tryDecrypt(k, doc).then(function (ok) {
              if (!ok) { done(); return; }
              return storeKey(it, k).then(function () {
                keepKey(it, k);
                reload();
              });
            });
          });
        });
      });
    }).catch(function () { done(); });
  }

  /* 모듈 문서의 잠금·본문 표시가 바뀔 때도 바로 확인한다 */
  function watchFrame(pane) {
    if (!pane) return;
    var id = pane.getAttribute("data-id");
    var f = pane.querySelector("iframe");
    if (!f) return;
    var d = null;
    try { d = f.contentDocument; } catch (e) { return; }
    if (!d || !d.documentElement || watched[id] === d) return;
    watched[id] = d;
    var targets = [];
    ["lock", "app"].forEach(function (k) {
      var el = d.getElementById(k);
      if (el) targets.push(el);
    });
    if (!targets.length) return;
    try {
      var mo = new MutationObserver(function () {
        if (frameLocked(f)) healIfLocked(pane);
      });
      targets.forEach(function (t) {
        mo.observe(t, { attributes: true, attributeFilter: ["hidden", "style", "class"] });
      });
    } catch (e) {}
  }

  /* 앱으로 돌아왔을 때 (모바일은 백그라운드에서 타이머가 밀린다) */
  function healPanes() {
    Array.prototype.forEach.call(stage.querySelectorAll(".pane"), function (p) {
      try { healIfLocked(p); } catch (e) {}
    });
  }
  /* 배경 검증에서 다시 만든 키가 있으면, 그 키를 쓰는 탭이 잠겨 있을 때 새로 불러온다 */
  function refreshUpdated(keys) {
    if (!keys || !keys.length) return;
    Array.prototype.forEach.call(stage.querySelectorAll(".pane"), function (p) {
      var f = p.querySelector("iframe");
      if (!f || !f.getAttribute("src")) return;
      var id = p.getAttribute("data-id");
      moduleItem(id, f).then(function (it) {
        if (!it || keys.indexOf(it.key) < 0) return;
        if (!frameLocked(f)) return;
        healCount[id] = 0;
        try { f.contentWindow.location.reload(); } catch (e) {}
      }).catch(function () {});
    });
  }

  /* 모듈 페이지의 자체 잠금 버튼은 앱 안에서 숨긴다(앱 상단 🔒 하나로 통일) */
  function tweakFrame(f) {
    try {
      var d = f.contentDocument;
      if (!d || !d.head || d.getElementById("hy-tweak")) return;
      var s = d.createElement("style");
      s.id = "hy-tweak";
      s.textContent = "#lockNow,.lock-now,#lockBtn,.lock-btn-top{display:none!important}";
      d.head.appendChild(s);
    } catch (e) {}
  }
  tabbar.addEventListener("click", function (e) {
    var b = e.target.closest(".tab");
    if (!b) return;
    var id = b.getAttribute("data-tab");
    if (id === curTab) {
      /* 이미 보고 있는 탭을 한 번 더 누르면 그 탭 맨 위로 */
      var pane = stage.querySelector(".pane.on iframe");
      try { pane.contentWindow.scrollTo({ top: 0, behavior: "smooth" }); } catch (er) {}
      var box = stage.querySelector(".pane.on");
      if (box) scheduleHeal(box);
      return;
    }
    activate(id);
    if (navigator.vibrate) { try { navigator.vibrate(8); } catch (er) {} }
  });
  window.addEventListener("hashchange", function () {
    var t = (location.hash || "").replace(/^#\/?/, "");
    if (TABS.indexOf(t) >= 0 && !appEl.hidden) activate(t, false);
  });

  /* ── 비밀번호 입력 ────────────────────────────────── */
  var busy = false;
  function failPass(msg) {
    busy = false;
    lockSubmit.disabled = false;
    lockLead.textContent = "비밀번호를 입력해 주세요";
    lockErr.textContent = msg || "비밀번호가 맞지 않아요. 다시 입력해 주세요.";
    lockEl.classList.remove("shake");
    void lockEl.offsetWidth;
    lockEl.classList.add("shake");
    setTimeout(function () {
      passInput.value = "";
      try { passInput.focus(); } catch (e) {}
    }, 420);
  }
  function submitPass() {
    if (busy) return;
    var pin = (passInput.value || "").trim();
    if (!pin) { lockErr.textContent = "비밀번호를 입력해 주세요."; return; }
    busy = true;
    lockSubmit.disabled = true;
    lockErr.textContent = "";
    lockLead.textContent = "확인하고 있어요";
    prepare(pin, true).then(function (res) {
      if (!res || !res.ok) {
        if (res && res.badPin) failPass();
        else failPass("자료를 받지 못했어요. 잠시 뒤 다시 입력해 주세요.");
        return;
      }
      writeSession(pin);
      store.set(KS.verify, todayStr());
      healCount = {}; healTotal = {}; reloads = {};
      busy = false;
      lockSubmit.disabled = false;
      openApp();
      toast("열었어요. 이 기기에서는 다시 묻지 않아요.");
    }).catch(function () { failPass("여는 중에 문제가 생겼어요. 한 번 더 입력해 주세요."); });
  }
  lockForm.addEventListener("submit", function (e) { e.preventDefault(); submitPass(); });
  passInput.addEventListener("input", function () { if (!busy) lockErr.textContent = ""; });

  /* ── 상단 버튼 ─────────────────────────────────────────── */
  $("brand").addEventListener("click", function (e) {
    e.preventDefault();
    var pane = stage.querySelector(".pane.on");
    if (!pane) return;
    var f = pane.querySelector("iframe");
    try { f.contentWindow.scrollTo({ top: 0, behavior: "smooth" }); } catch (er) {}
  });
  $("reloadBtn").addEventListener("click", function () {
    var pane = stage.querySelector(".pane.on");
    if (!pane) return;
    var f = pane.querySelector("iframe");
    try { f.contentWindow.location.reload(); toast("새로 고쳤어요"); } catch (e) {}
  });
  $("lockBtn").addEventListener("click", function () {
    clearKeys();
    toast("잠갔어요");
    setTimeout(function () { location.replace(location.pathname); }, 320);
  });

  /* ── 설치 ──────────────────────────────────────────────── */
  var deferred = null;
  function standalone() {
    return (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
      window.navigator.standalone === true;
  }
  function checkInstallUI() {
    var hint = $("installHint");
    if (standalone()) { hint.hidden = true; $("installBar").hidden = true; return; }
    hint.hidden = false;
    if (deferred && store.get(KS.installX) !== "1") $("installBar").hidden = false;
  }
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    deferred = e;
    checkInstallUI();
  });
  window.addEventListener("appinstalled", function () {
    deferred = null;
    $("installBar").hidden = true;
    $("installHint").hidden = true;
    toast("홈 화면에 설치했어요");
  });
  $("installGo").addEventListener("click", function () {
    if (!deferred) { openSheet(); return; }
    deferred.prompt();
    deferred.userChoice.then(function (r) {
      if (r && r.outcome === "accepted") toast("설치하고 있어요");
      $("installBar").hidden = true;
      deferred = null;
    }).catch(function () {});
  });
  $("installX").addEventListener("click", function () {
    $("installBar").hidden = true;
    store.set(KS.installX, "1");
  });
  $("installHint").addEventListener("click", openSheet);
  function openSheet() { $("sheet").hidden = false; }
  function closeSheet() { $("sheet").hidden = true; }
  $("sheetClose").addEventListener("click", closeSheet);
  $("sheet").addEventListener("click", function (e) {
    if (e.target.getAttribute("data-close")) closeSheet();
  });

  /* ── 토스트 ────────────────────────────────────────────── */
  var toastEl = $("toast"), toastT = null;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("on");
    clearTimeout(toastT);
    toastT = setTimeout(function () { toastEl.classList.remove("on"); }, 2200);
  }

  /* ── 시작 ──────────────────────────────────────────────── */
  function todayStr() {
    var n = new Date();
    return n.getFullYear() + "-" + ("0" + (n.getMonth() + 1)).slice(-2) + "-" + ("0" + n.getDate()).slice(-2);
  }
  function init() {
    if (!("crypto" in window) || !crypto.subtle) {
      bootEl.hidden = true;
      showLock("이 브라우저에서는 암호를 풀 수 없어요. 최신 Chrome으로 열어 주세요.");
      passInput.disabled = true;
      lockSubmit.disabled = true;
      return;
    }
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("../sw.js", { scope: "/morning-insight/" })
        .then(function (reg) { try { reg.update(); } catch (e) {} })
        .catch(function () {});
    }
    var sess = readSession();
    if (!sess || !deobf(sess.pin)) { showLock(""); return; }
    var pin = deobf(sess.pin);
    showBoot("여는 중");
    prepare(pin, false).then(function (res) {
      if (res && res.badPin) {
        clearKeys();
        showLock("비밀번호를 다시 한 번 입력해 주세요.");
        return;
      }
      /* 화면은 먼저 연다. 키 확인은 뒤에서 조용히 한다.
         같은 날 다시 빌드하면 salt가 바뀌어 예전 키가 무효가 되므로,
         하루 한 번(`hy.verify.v1`)만 보던 예전 방식은 그날의 두 번째 발행을 놓쳤다. */
      writeSession(pin);
      openApp();
      verifyAll(pin).then(function (updated) {
        store.set(KS.verify, todayStr());
        refreshUpdated(updated);
      }).catch(function () {});
    }).catch(function () { showLock(""); });
  }

  stage.addEventListener("load", function (e) {
    if (e.target && e.target.tagName === "IFRAME") {
      tweakFrame(e.target);
      var pane = e.target.closest(".pane");
      if (!pane) return;
      var id = pane.getAttribute("data-id");
      healCount[id] = 0;
      healing[id] = false;
      watchFrame(pane);
      setTimeout(function () { try { healIfLocked(pane); } catch (er) {} }, 700);
      scheduleHeal(pane);
    }
  }, true);

  document.addEventListener("visibilitychange", function () {
    if (document.hidden || appEl.hidden) return;
    healTotal = {};   /* 앱으로 돌아올 때마다 다시 시도할 여유를 준다 */
    reloads = {};
    healPanes();
  });
  window.addEventListener("pageshow", function () {
    if (!appEl.hidden) healPanes();
  });


  init();
})();
