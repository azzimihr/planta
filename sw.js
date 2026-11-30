const CACHE_PREFIX = 'aio-pwa-';
const CACHE_NAME = `${CACHE_PREFIX}v3`;
const APP_URL = new URL('./index.html', self.location.href).href;
const APP_SHELL = [
    './',
    './index.html',
    './manifest.webmanifest',
    './favicon.jpeg',
    './pwa-icon-192.png',
    './pwa-icon-512.png',
    './styles.css',
    './console.css',
    './calendar.css',
    './goals.css',
    './console.js',
    './calendar-core.js',
    './calendar-commands.js',
    './calendar-render.js',
    './calendar-firebase.js',
    './calendar-ui.js',
    './goals-core.js',
    './goals-ui.js',
    './background-webgl.js',
    './script.js',
];

self.addEventListener('install', event => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(cache => cache.addAll(APP_SHELL))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys()
            .then(keys => Promise.all(keys
                .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
                .map(key => caches.delete(key))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', event => {
    const request = event.request;
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.origin !== self.location.origin) return;

    if (request.mode === 'navigate') {
        event.respondWith((async () => {
            try {
                const response = await fetch(request);
                if (response.ok) {
                    const cache = await caches.open(CACHE_NAME);
                    await cache.put(APP_URL, response.clone());
                }
                return response;
            } catch (error) {
                const cached = await caches.match(APP_URL);
                if (cached) {
                    console.info('[pwa] serving cached app shell while offline');
                    return cached;
                }
                throw error;
            }
        })());
        return;
    }

    event.respondWith((async () => {
        try {
            const response = await fetch(request, { cache: 'no-cache' });
            if (response.ok) {
                const cache = await caches.open(CACHE_NAME);
                await cache.put(request, response.clone());
            }
            return response;
        } catch (error) {
            const cached = await caches.match(request);
            if (cached) {
                console.info(`[pwa] serving cached resource while offline: ${url.pathname}`);
                return cached;
            }
            throw error;
        }
    })());
});
