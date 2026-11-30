/* Service worker : garde une copie de l'appli et des cours sur l'appareil pour qu'ils marchent hors ligne.
   - l'appli (src/) : réseau d'abord, copie de secours hors ligne -> toujours à jour quand on est connecté ;
   - les cours (ressources_langues/) : l'appli envoie la liste de leurs fichiers (course.json › offline) avec leur version ;
     ils sont copiés une fois, puis servis depuis la copie. Une nouvelle version remplace l'ancienne. */
const SHELL_CACHE = 'lm-shell';
const RUNTIME = 'lm-runtime';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest',
  'css/app.css', 'js/app.js', 'js/pad.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  '../ressources_langues/index.json',
];
const MEDIA = /\.(mp3|m4a|ogg|wav|apkg|pdf|png|jpe?g|webp|svg|woff2?)$/i;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

async function networkFirst(request) {
  try {
    const res = await withTimeout(fetch(request), 4000);
    if (res.ok) (await caches.open(SHELL_CACHE)).put(request, res.clone());
    return res;
  } catch (e) {
    const hit = await caches.match(request, { ignoreSearch: true });
    if (hit) return hit;
    if (request.mode === 'navigate') return caches.match('index.html');
    throw e;
  }
}

async function cacheFirst(request) {
  const hit = await caches.match(request, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(request);
  if (res && (res.ok || res.type === 'opaque')) (await caches.open(RUNTIME)).put(request, res.clone());
  return res;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const font = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (font || (url.origin === self.location.origin && MEDIA.test(url.pathname))) {
    event.respondWith(cacheFirst(req));
  } else if (url.origin === self.location.origin) {
    event.respondWith(networkFirst(req));
  }
});

// Copie hors ligne d'un cours : { type: 'cache-course', id, version, files: [URL absolues] }
self.addEventListener('message', (event) => {
  const msg = event.data || {};
  if (msg.type !== 'cache-course') return;
  event.waitUntil((async () => {
    const name = `lm-course-${msg.id}-${msg.version}`;
    const cache = await caches.open(name);
    let failed = 0;
    for (const f of msg.files) {
      if (await cache.match(f)) continue;
      try {
        const res = await fetch(f, { cache: 'reload' });
        if (res.ok) await cache.put(f, res); else failed++;
      } catch (_) { failed++; }
    }
    if (!failed) {
      for (const key of await caches.keys()) {
        if (key.startsWith(`lm-course-${msg.id}-`) && key !== name) await caches.delete(key);
      }
    }
    if (event.source) event.source.postMessage({ type: 'course-cached', id: msg.id, version: msg.version, failed });
  })());
});
