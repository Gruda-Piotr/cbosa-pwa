// Copyright (c) 2026 Gruda-Piotr. Wszelkie prawa zastrzeżone. Licencja testowa – zob. LICENSE.
// Service worker: powłoka aplikacji z pamięci podręcznej, dane – najpierw sieć.
const VERSION = "v5";
const SHELL = `cbosa-shell-${VERSION}`;
const DATA = "cbosa-data";
const DOCS = "cbosa-docs";
const SHELL_FILES = [
  "./", "index.html", "styles.css", "app.js", "parse.js", "config.js", "manifest.webmanifest",
  "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("cbosa-shell-") && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function networkFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    throw new Error("offline");
  }
}

async function cacheFirst(req, cacheName) {
  const hit = await caches.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) (await caches.open(cacheName)).put(req, res.clone());
  return res;
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.includes("/data/doc/")) e.respondWith(cacheFirst(e.request, DOCS));
  else if (url.pathname.includes("/data/")) e.respondWith(networkFirst(e.request, DATA));
  else e.respondWith(networkFirst(e.request, SHELL));
});
