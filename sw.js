// Family Neat — service worker: la app abre sin conexión con la última versión vista.
// Red primero (para no servir código viejo) y caché como respaldo.
const CACHE = 'family-neat-v22';
const BASICOS = ['./', 'index.html', 'styles.css?v=34', 'script.js?v=37', 'firebase-config.js', 'logo1.png', 'manifest.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(BASICOS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const { request } = e;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return; // Firebase y CDNs, directos a la red
  e.respondWith(
    fetch(request).then((resp) => {
      if (resp.ok) { const copia = resp.clone(); caches.open(CACHE).then((c) => c.put(request, copia)); }
      return resp;
    }).catch(() => caches.match(request).then((r) => r || caches.match('index.html')))
  );
});
