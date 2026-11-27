// Service Worker: speichert NUR die App-Dateien für den Offline-Start (keine Kamerabilder).
const CACHE = 'darts-v1795781902721';
const FILES = ['./', './announce.js', './app.css', './app.js', './apple-touch-icon.png', './board.js', './camera.js', './checkout.js', './crop.js', './detector.js', './homography.js', './icon-192.png', './icon-512.png', './index.html', './manifest.webmanifest', './overlay.js', './rules.js', './speech.js'];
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
