/* sppt 记账 —— 缓存策略：页面与代码一律网络优先，只有断网时才用缓存。
   这样改了代码，用户下次打开就能拿到新版，不会卡在旧版本上。 */
const CACHE = 'sppt-v10';
const ASSETS = ['./', './index.html', './style.css?v=10', './app.js?v=10', './manifest.json', './vendor/workbuddy-cloud-sdk.js', './config.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png', './icons/favicon-32.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => Promise.all(ASSETS.map((u) => c.add(u).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // 页面：网络优先，失败回退缓存（保证离线能打开）
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req, { cache: 'no-store' }).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./index.html', copy)).catch(() => null);
        }
        return res;
      }).catch(() => caches.match('./index.html', { ignoreSearch: true }).then((hit) => hit || caches.match('./')))
    );
    return;
  }

  // 静态资源：同样网络优先，断网才用缓存
  e.respondWith(
    fetch(req, { cache: 'no-store' }).then((res) => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => null);
      }
      return res;
    }).catch(() => caches.match(req))
  );
});
