/* Desert Run AE cache: big game files cached after first visit for fast entry */
const CACHE = "desert-run-v8";
self.addEventListener("install", e => { self.skipWaiting(); });
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (url.search) return; // version-bust reload: network only
  const big = /\.(js|glb|bin|jpg|png|mp3)$/.test(url.pathname);
  if (!big) return; // HTML/API: network as usual
  e.respondWith(
    caches.open(CACHE).then(async cache => {
      const hit = await cache.match(e.request);
      const net = fetch(e.request).then(r => { if (r.ok) cache.put(e.request, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    })
  );
});
