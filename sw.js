// Offline copy. Network first (so a new version shows up on the next open), cache as the fallback.
// Every network fetch skips the browser's own HTTP cache (GitHub Pages lets it keep files for 10
// minutes), so a phone never runs a stale mix of old and new files after an update.
const CACHE = 'metronome-v14';
const CORE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './favicon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './src/styles.css',
  './src/main.js',
  './src/tray.js',
  './icons/badge-96.png',
  './src/metronome/mount.js',
  './src/metronome/icons.js',
  './src/metronome/tempo.js',
  './src/metronome/rhythm.js',
  './src/metronome/palos.js',
  './src/metronome/engine.js',
  './src/metronome/trainers.js',
  './src/metronome/practice-timer.js',
  './src/metronome/practice-log.js',
  './src/metronome/state.js',
  './src/metronome/sounds.js',
  './src/metronome/scheduler.js',
  './src/metronome/wake.js',
  './src/metronome/background.js',
  './src/activity/activity-core.js',
  './src/activity/outbox.js',
];

const fresh = (u) => new Request(u, { cache: 'no-cache', credentials: 'same-origin' });

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE.map(fresh))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('metronome-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (e) => {
  const d = e.data || {};
  if (d.type === 'SKIP_WAITING') self.skipWaiting();
  if (d.type === 'cache' && Array.isArray(d.urls)) {
    const same = d.urls.filter((u) => { try { return new URL(u).origin === self.location.origin; } catch { return false; } });
    caches.open(CACHE).then((c) => Promise.all(same.map((u) => c.add(fresh(u)).catch(() => {}))));
  }
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(fresh(req.url))
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(async () => {
        const hit = await caches.match(req, { ignoreSearch: true });
        if (hit) return hit;
        if (req.mode === 'navigate') return (await caches.match('./index.html')) || recovery();
        return new Response('', { status: 504 });
      }),
  );
});

function recovery() {
  return new Response('<!doctype html><meta name="viewport" content="width=device-width"><body style="background:#000;color:#fff;font:18px Roboto,sans-serif;padding:24px">The metronome needs one online open before it works offline. Connect and reload.</body>', { headers: { 'Content-Type': 'text/html' } });
}

// Tapping the tray notification brings the app back (or opens it if it was closed).
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || self.registration.scope;
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of list) {
      if (client.url.startsWith(self.registration.scope) && 'focus' in client) {
        client.postMessage({ type: 'tray-tapped' });
        return client.focus();
      }
    }
    return self.clients.openWindow(url);
  })());
});
