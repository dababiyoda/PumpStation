/* Keeps the app itself opening without a connection. Account data is never cached. */
const SHELL = 'ps-shell-2';
self.addEventListener('install', (e) => e.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        if (r.ok) caches.open(SHELL).then((c) => c.put(e.request, r.clone())).catch(() => {});
        return r.clone();
      })
      .catch(() => caches.match(e.request).then((r) => r ?? Response.error()))
  );
});
