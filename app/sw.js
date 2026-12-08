/* Bitácora de Campo — service worker: app usable sin internet */
const CACHE = "bitacora-v1";
const SHELL = [
  "./",
  "./index.html",
  "./app.js",
  "./app.css",
  "./manifest.webmanifest",
  "../styles.css",
  "../favicon.svg",
  "../manual.html",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;

  // Fuentes de Google: cache-first con actualización en segundo plano
  if (url.hostname.includes("fonts.g")) {
    e.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const hit = await cache.match(e.request);
        const refresh = fetch(e.request).then((res) => {
          cache.put(e.request, res.clone());
          return res;
        });
        return hit || refresh;
      })
    );
    return;
  }

  // Lo demás: red primero, caché como respaldo (y guarda lo nuevo)
  if (url.origin === location.origin) {
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
          return res;
        })
        .catch(() => caches.match(e.request).then((hit) => hit || caches.match("./index.html")))
    );
  }
});
