// The server puts `const BUILD = { version, files }` above this line. Any changed file gives a
// new version, the browser notices it at the next opening and installs the new set as a whole.

const CACHE = `app-${BUILD.version}`;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(BUILD.files.map(file => new Request(file, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { pathname, origin } = new URL(event.request.url);
  if (event.request.method !== 'GET' || origin !== location.origin || pathname.startsWith('/api/')) return;
  const file = event.request.mode === 'navigate' ? '/' : pathname;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return await cache.match(file) ?? fetch(event.request);
  })());
});

const openPages = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true });

self.addEventListener('push', event => {
  event.waitUntil((async () => {
    // iOS cancels the subscription if a push shows nothing, so there is always something to show.
    let message = { title: 'Розклад змінився', body: '', url: '/' };
    try {
      message = event.data.json();
    } catch {
      // Keep the general text.
    }
    await self.registration.showNotification(message.title, {
      body: message.body,
      icon: '/icons/icon-192.png',
      lang: 'uk',
      data: { url: message.url },
    });
    for (const page of await openPages()) page.postMessage({ type: 'changed' });
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = event.notification.data?.url ?? '/';
  event.waitUntil((async () => {
    const [page] = await openPages();
    if (!page) return self.clients.openWindow(url);
    await page.focus().catch(() => {});
    page.postMessage({ type: 'open', url });
  })());
});
