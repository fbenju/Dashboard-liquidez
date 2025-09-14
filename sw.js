const CACHE_NAME = 'liquidity-v1';
const ASSETS = ['/', '/index.html', '/style.css', '/app.js', '/config.js', '/manifest.json'];

self.addEventListener('install', ev => {
  ev.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS)));
});

self.addEventListener('fetch', ev => {
  ev.respondWith(
    caches.match(ev.request).then(resp => resp || fetch(ev.request))
  );
});
