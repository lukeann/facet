'use strict';
// Service worker: caches the app shell so the app opens and works offline (reading, word list, review).
// Translation / dictionary lookups go to the network as usual. The two placeholder constants below are
// filled in by scripts/build-web.js; the cache name changes with every build, which is what triggers an update.

const CACHE = 'facet-0.1.0-1826d2a863';
const FILES = ["./","boot.js","gloss-core.js","icons/apple-touch-icon.png","icons/icon-192.png","icons/icon-512.png","icons/icon-maskable-512.png","index.html","main/app.js","main/articles.js","main/discover.js","main/exam.js","main/main.css","main/review.js","main/study.js","manifest.webmanifest","shared/lookup.css","shared/lookup.js","shared/picker.js","shared/tokens.css","shared/ui.js","starter/books/pg-11/1.json","starter/index.json","starter/items/gv-56cb209bbf.json","starter/items/nasa-175ece8ca3.json","starter/items/nasa-ab6a375bb9.json","starter/items/voa-69ba14680e.json","starter/items/voa-b51aec9338.json","starter/items/voa-f95fce1be0.json","starter/items/wiki-galileo-galilei.json","starter/items/wiki-humanism.json","starter/items/wiki-internet.json","starter/items/wiki-jean-paul-sartre.json","starter/items/wiki-machine-learning.json","starter/items/wiki-marie-curie.json"];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => (k.startsWith('gloss-') || k.startsWith('facet-')) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return; // APIs: straight to the network
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req)),
  );
});
