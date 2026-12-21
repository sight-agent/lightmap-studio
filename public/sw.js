const CACHE_NAME = '__LIGHTMAP_CACHE_NAME__';
const PRECACHE_URLS = /*__LIGHTMAP_PRECACHE_URLS__*/ [
  './',
  './index.html',
  './manifest.webmanifest',
  './favicon.svg',
  './icon-192.png',
  './icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('lightmap-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Navigation requests (covers ./, ./index.html, and ./?mode=display for Window B offline!)
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            event.waitUntil(
              caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy))
            );
          }
          return response;
        })
        .catch(async () => {
          const cached =
            (await caches.match('./index.html', { ignoreVary: true })) ||
            (await caches.match('./', { ignoreVary: true })) ||
            (await caches.match(request, { ignoreVary: true }));
          if (cached) return cached;
          return new Response('Offline', { status: 503, statusText: 'Offline' });
        })
    );
    return;
  }

  // Static assets (JS modules with crossorigin, CSS, icons, manifest):
  // ignoreVary: true ensures Vary: Origin / Accept-Encoding never causes an offline cache miss.
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached =
        (await cache.match(request, { ignoreVary: true })) ||
        (await cache.match(request.url, { ignoreVary: true })) ||
        (await caches.match(request, { ignoreVary: true }));

      if (cached) {
        event.waitUntil(
          fetch(request)
            .then((response) => {
              if (response && response.ok) {
                return cache.put(request.url, response.clone());
              }
              return undefined;
            })
            .catch(() => undefined)
        );
        return cached;
      }

      try {
        const response = await fetch(request);
        if (response && response.ok) {
          event.waitUntil(cache.put(request.url, response.clone()));
        }
        return response;
      } catch {
        return new Response('Offline', { status: 503, statusText: 'Offline' });
      }
    })()
  );
});
