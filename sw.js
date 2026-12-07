/* MOTIF — Service Worker
   · 앱 셸은 미리 캐시해서 홈 화면 앱이 오프라인에서도 뜨게 한다.
   · 암호문(.enc.json)·발행 데이터(data/*.json)·발행일 목록은 절대 캐시하지 않는다(옛 데이터 방지).
   · HTML은 네트워크 우선(매일 갱신되는 페이지), CSS/JS/이미지는 캐시 우선 + 백그라운드 갱신. */
"use strict";

var VER = "hy-17";
var SHELL_CACHE = "hy-shell-" + VER;
var STATIC_CACHE = "hy-static-" + VER;
var SCOPE = "/morning-insight/";
var SHELL = [
  SCOPE + "app/",
  SCOPE + "app/app.css",
  SCOPE + "app/app-20261207.js",
  SCOPE + "app/manifest.webmanifest",
  SCOPE + "app/icons/icon-192.png",
  SCOPE + "app/icons/icon-512.png",
  SCOPE + "app/icons/apple-touch-icon.png"
];

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(SHELL_CACHE)
      .then(function (c) {
        /* addAll은 브라우저 HTTP 캐시(최대 10분)를 그대로 쓸 수 있어 새 app.js가 묻힌다.
           셸은 매번 서버에서 새로 받아 둔다. */
        return Promise.all(SHELL.map(function (u) {
          return fetch(new Request(u, { cache: "reload" })).then(function (res) {
            if (res && res.ok) return c.put(u, res);
          }).catch(function () {});
        }));
      })
      .catch(function () {})
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k.indexOf("hy-") === 0 && k !== SHELL_CACHE && k !== STATIC_CACHE) return caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

function isPrivateData(url) {
  return /\.enc\.json$/.test(url.pathname) || /\/data\/[^/]+\.json$/.test(url.pathname) ||
    /\/dates\.json$/.test(url.pathname);
}
function isBigMedia(url) {
  return /\/audio\//.test(url.pathname) || /\.(mp3|m4a|wav|ogg)$/i.test(url.pathname);
}

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;

  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf(SCOPE) !== 0) return;

  /* 암호문·발행일 목록: 손대지 않고 그대로 네트워크로 */
  if (isPrivateData(url)) return;
  /* 음성 파일: 범위 요청이 많으므로 건드리지 않는다 */
  if (isBigMedia(url)) return;

  /* 페이지 이동: 네트워크 우선 */
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req, { cache: "no-cache" }).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(SHELL_CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function () {
        return caches.match(req).then(function (hit) {
          return hit || caches.match(SCOPE + "app/");
        });
      })
    );
    return;
  }

  /* 스크립트는 항상 새로 받는다 — 예전 캐시(app.js)가 남아 옛 화면이 뜨는 일 방지 */
  if (/\/assets\/js\//.test(url.pathname)) {
    e.respondWith(
      fetch(req, { cache: "no-cache" }).then(function (res) {
        if (res && res.ok && res.type === "basic") {
          var copy = res.clone();
          caches.open(STATIC_CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function () {
        return caches.match(req, { ignoreSearch: true });
      })
    );
    return;
  }

  /* 그 밖의 정적 자원: 캐시 먼저, 뒤에서 갱신
     (?v=… 가 붙은 요청도 셸에 받아 둔 최신 파일로 응답한다) */
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(function (hit) {
      var net = fetch(req).then(function (res) {
        if (res && res.ok && res.type === "basic") {
          var copy = res.clone();
          caches.open(STATIC_CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function () { return hit; });
      return hit || net;
    })
  );
});
