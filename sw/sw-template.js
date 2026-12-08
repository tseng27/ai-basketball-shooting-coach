/* AI 投籃教練 Service Worker（建置時由 vite.config.ts 產生 dist/sw.js）
 * - 安裝時把 App 所有檔案（JS、CSS、MediaPipe WASM、Pose 模型、圖示…）下載到 Cache Storage
 * - 之後一律優先從本機快取回應，沒有網路也能啟動與分析
 */
const CACHE_VERSION = __CACHE_VERSION__;
const PRECACHE = __PRECACHE_MANIFEST__; // [{ url, size, hash, kind }]
const CACHE_NAME = `ai-coach-${CACHE_VERSION}`;

const scopeUrl = (path) => new URL(path, self.registration.scope).href;

async function broadcast(msg) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true });
  for (const c of clients) c.postMessage(msg);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      let done = 0;
      const total = PRECACHE.length;
      // 依序下載，大檔（WASM、模型）也能回報進度；每個檔案驗證大小
      for (const entry of PRECACHE) {
        const url = scopeUrl(entry.url);
        const existing = await cache.match(url, { ignoreVary: true });
        if (!existing) {
          const res = await fetch(url, { cache: 'reload' });
          if (!res.ok) throw new Error(`下載失敗 ${entry.url}: HTTP ${res.status}`);
          const blob = await res.clone().blob();
          if (blob.size !== entry.size) {
            throw new Error(`檔案大小不符 ${entry.url}: ${blob.size} != ${entry.size}`);
          }
          await cache.put(url, res);
        }
        done++;
        broadcast({ type: 'precache-progress', done, total, url: entry.url, version: CACHE_VERSION });
      }
      await self.skipWaiting();
    })().catch((err) => {
      broadcast({ type: 'precache-error', message: String(err && err.message ? err.message : err) });
      throw err;
    }),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('ai-coach-') && key !== CACHE_NAME) await caches.delete(key);
      }
      await self.clients.claim();
      broadcast({ type: 'sw-activated', version: CACHE_VERSION });
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'get-manifest') {
    const reply = event.ports && event.ports[0] ? event.ports[0] : event.source;
    reply.postMessage({
      type: 'manifest',
      version: CACHE_VERSION,
      cacheName: CACHE_NAME,
      scope: self.registration.scope,
      entries: PRECACHE,
    });
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      if (req.mode === 'navigate') {
        const shell = await cache.match(scopeUrl('index.html'), { ignoreVary: true });
        if (shell) return shell;
      }
      const hit = await cache.match(req, { ignoreSearch: true, ignoreVary: true });
      if (hit) return hit;
      return fetch(req);
    })(),
  );
});
