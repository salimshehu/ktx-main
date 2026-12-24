const CACHE_NAME = 'farms-offline-v21';
const APP_SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/register',
  '/register.html',
  '/farms',
  '/tlog',
  '/biotx',
  '/techx',
  '/index.css',
  '/src/web/js/main.js',
  '/src/web/js/core/api.js',
  '/src/web/js/core/dom.js',
  '/src/web/js/core/offline.js',
  '/src/web/js/site/header.js',
  '/src/web/js/site/slideshow.js',
  '/src/web/js/site/sectorPanel.js',
  '/src/web/js/site/previews.js',
  '/src/web/js/site/reviews.js',
  '/src/web/js/site/mobileApp.js',
  '/src/web/js/site/contact.js',
  '/src/web/js/site/heroCanvas.js',
  '/src/web/js/i18n/hausa.js',
  '/src/web/js/forms/registration.js',
  '/src/web/js/farms/hub.js',
  '/src/web/js/farms/walkMapper.js',
  '/src/web/js/farms/satellite.js',
  '/src/web/js/farms/navigator.js',
  '/src/web/js/farms/aiHealth.js',
  '/src/web/js/farms/insights.js',
  '/src/web/js/tlog/tride.js',
  '/src/shared/cropAdvisor.js',
  '/src/shared/farmHealthAI.js',
  '/src/shared/fieldNavigator.js',
  '/src/shared/hausaLocalization.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Network-first with cache fallback so live updates appear immediately when online
  event.respondWith(
    fetch(request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return res;
      })
      .catch(() => caches.match(request))
  );
});
