/**
 * JITTEr Mobile — Service Worker
 * Enables offline access and PWA installability.
 */

const CACHE_NAME = "jitter-mobile-v1";
const ASSETS = [
  "./",
  "./index.html",
  "./app.js",
  "./mobile.css",
  "./manifest.webmanifest",
  "./icon-192.svg",
  "./icon-512.svg",
];

// Install: cache all assets
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

// Activate: clean old caches
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Fetch: cache-first strategy
self.addEventListener("fetch", (event) => {
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request))
  );
});
