// Minimal service worker: only what's needed to install SYNCZAG as an app (PWA) and open it offline-gracefully.
// - Never touches the API (another origin) or /version.json, so data and VersionWatcher updates always come live.
// - /assets/* files have a content hash in their name → safe to serve from cache first.
// - Page loads go to the network first; only when offline does it fall back to the last cached page.
// v2 (29 ธ.ค. 2569): drops caches from v1, which could hold index.html saved under a CSS/JS name
// (a missing asset got the SPA rewrite = 200 HTML) and showed the app without styles.
const CACHE = 'sz-v2';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/version.json' || url.pathname === '/sw.js') return;

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok) (await caches.open(CACHE)).put('/', res.clone());
        return res;
      } catch {
        return (await caches.match('/')) || Response.error();
      }
    })());
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      // Only keep real asset files: an HTML answer here means the file doesn't exist (SPA fallback).
      const type = res.headers.get('content-type') || '';
      if (res.ok && !type.includes('text/html')) (await caches.open(CACHE)).put(req, res.clone());
      return res;
    })());
  }
});
