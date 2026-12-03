/* Discord OS – Service Worker: App-Installation, Offline-Hinweis und Push-Benachrichtigungen. */
const CACHE = 'dos-shell-v1';
const SHELL = ['/offline.html', '/icons/icon-192.png', '/icons/badge-96.png', '/favicon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api') || url.pathname.startsWith('/ws')) return;
  // Seitenaufrufe: immer aktuell aus dem Netz, nur ohne Verbindung den Offline-Hinweis zeigen
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match('/offline.html')));
    return;
  }
  // Gehashte Dateien ändern sich nie – aus dem Cache, sonst laden und merken
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(CACHE).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) c.put(req, res.clone());
        return res;
      }),
    );
  }
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'Discord OS', body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    (async () => {
      // Ist das Dashboard dieses Servers gerade sichtbar, zeigt es die Meldung selbst an (Glocke)
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const visible = windows.some((w) => w.visibilityState === 'visible' && data.guildId && new URL(w.url).pathname.startsWith(`/guild/${data.guildId}`));
      if (visible && data.kind !== 'test') return;
      await self.registration.showNotification(data.title || 'Discord OS', {
        body: [data.guildName, data.body].filter(Boolean).join(' · '),
        icon: '/icons/icon-192.png',
        badge: '/icons/badge-96.png',
        tag: data.tag,
        renotify: data.kind === 'raid',
        requireInteraction: data.kind === 'raid',
        data: { url: data.url || '/servers' },
      });
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/servers', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const existing = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (existing) {
        await existing.focus();
        if ('navigate' in existing) return existing.navigate(target);
        return undefined;
      }
      return self.clients.openWindow(target);
    })(),
  );
});
