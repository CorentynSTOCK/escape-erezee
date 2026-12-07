const CACHE_PREFIX = "escape-erezee-";
const CACHE_NAME = CACHE_PREFIX + "v202";
const APP_SHELL = [
  "./index.html",
  "./styles.css?v=202",
  "./app.js?v=202",
  "./image-fallback.js?v=202",
  "./manifest.webmanifest",
  "./assets/icon.svg",
  "./assets/logo-stock-sevrin-v90.jpg?v=157",
];
const shellUrls = new Set(APP_SHELL.map((file) => new URL(file, self.registration.scope).href));
const homePaths = new Set([
  new URL("./", self.registration.scope).pathname,
  new URL("./index.html", self.registration.scope).pathname,
]);

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(APP_SHELL);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const expired = keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME);
    await Promise.all(expired.map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (event.request.mode === "navigate" && homePaths.has(url.pathname)) {
    event.respondWith(
      fetch(event.request).catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        return (await cache.match("./index.html")) || Response.error();
      }),
    );
    return;
  }

  if (event.request.mode !== "navigate" && shellUrls.has(url.href)) {
    event.respondWith(caches.open(CACHE_NAME).then(async (cache) => (
      (await cache.match(event.request)) || fetch(event.request)
    )));
  }
});
