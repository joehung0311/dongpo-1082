/* 東坡穿越記 離線快取（Service Worker）
   - 安裝時預先快取整個遊戲，之後沒有網路也能玩。
   - 頁面本身「網路優先」：有網路時拿最新版，離線時用快取。
   - 帶 ?v= 版本號的 CSS／JS 與圖示「快取優先」；改版時請同步更新 VERSION 與 index.html 的 ?v=。
   - Google Fonts 第一次連線時順便存下，離線時沿用；沒存到就退回系統字型。 */
const VERSION = "2.1.0";
const CACHE = "dongpo1082-" + VERSION;
const FONT_CACHE = "dongpo1082-fonts";
const SHELL = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "css/style.css?v=" + VERSION,
  "js/data.js?v=" + VERSION,
  "js/app.js?v=" + VERSION,
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
  "icons/apple-touch-icon.png"
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((k) => k.startsWith("dongpo1082-") && k !== CACHE && k !== FONT_CACHE)
        .map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // 字型：快取優先，沒有再上網抓並存起來
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    e.respondWith(
      caches.open(FONT_CACHE).then((c) => c.match(req).then((hit) => hit ||
        fetch(req).then((res) => {
          if (res.ok || res.type === "opaque") c.put(req, res.clone());
          return res;
        })))
    );
    return;
  }
  if (url.origin !== self.location.origin) return;

  // 頁面：網路優先，離線時用快取
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put("index.html", copy)); }
          return res;
        })
        .catch(() => caches.match("index.html"))
    );
    return;
  }

  // 其他同站資源：快取優先
  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }))
  );
});
