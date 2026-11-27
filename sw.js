// Service Worker: speichert NUR die App-Dateien für den Offline-Start (keine Kamerabilder).
const CACHE = 'darts-v1';
const FILES = [
  './', './index.html', './manifest.webmanifest', './css/app.css',
  './src/ui/app.js', './src/ui/overlay.js', './src/ui/speech.js',
  './src/core/board.js', './src/core/rules.js', './src/core/checkout.js', './src/core/announce.js', './src/core/homography.js',
  './src/vision/detector.js', './src/vision/camera.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Netz zuerst (damit Updates ankommen), sonst Cache (offline)
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
