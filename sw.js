/* Foto Reset – service worker: apka działa bez internetu. Niczego nie wysyła. */
const CACHE = 'fotoreset-0.2.0';
const FILES = [
  './', 'index.html', 'styles.css', 'app.js', 'zip.js', 'manifest.webmanifest',
  'icons/logo.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/maskable-512.png',
  'fonts/cormorant-garamond-latin-500-normal.woff2', 'fonts/cormorant-garamond-latin-ext-500-normal.woff2',
  'fonts/cormorant-garamond-latin-600-normal.woff2', 'fonts/cormorant-garamond-latin-ext-600-normal.woff2',
  'fonts/manrope-latin-400-normal.woff2', 'fonts/manrope-latin-ext-400-normal.woff2',
  'fonts/manrope-latin-500-normal.woff2', 'fonts/manrope-latin-ext-500-normal.woff2',
  'fonts/manrope-latin-600-normal.woff2', 'fonts/manrope-latin-ext-600-normal.woff2',
  'fonts/manrope-latin-700-normal.woff2', 'fonts/manrope-latin-ext-700-normal.woff2'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Najpierw sieć dla samej apki (żeby aktualizacje dochodziły), w razie braku sieci – pamięć podręczna.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
