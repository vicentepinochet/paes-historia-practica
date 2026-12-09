// Service worker: deja la app abrir sin internet.
//
// - La "cáscara" (HTML, CSS, JS, íconos, imágenes) se guarda en el caché del navegador.
//   Primero se intenta la red (para recibir actualizaciones) y, si no hay, el caché.
// - Firebase (gstatic) y las fuentes: caché primero (son archivos versionados).
// - /api/* NUNCA pasa por aquí: el banco (que puede ser premium) lo guarda app.js
//   en el almacenamiento del propio usuario, no en un caché compartido.
//
// Al cambiar archivos de la cáscara, subir VERSION para limpiar el caché viejo.
const VERSION = 'v1';
const SHELL = `shell-${VERSION}`;
const CDN = `cdn-${VERSION}`;
const SHELL_FILES = ['/', '/index.html', '/styles.css', '/app.js', '/manifest.webmanifest',
  '/icons/icon-192.png', '/icons/apple-touch-icon.png', '/icons/favicon-32.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then(c => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== SHELL && k !== CDN).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === location.origin) {
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/.netlify/')) return;
    event.respondWith(networkFirst(req, url));
    return;
  }
  if (/(^|\.)gstatic\.com$|fonts\.googleapis\.com$/.test(url.hostname)) {
    event.respondWith(cacheFirst(req));
  }
});

async function networkFirst(req, url) {
  const cache = await caches.open(SHELL);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(url.pathname === '/' || req.mode === 'navigate' ? '/' : req, res.clone());
    return res;
  } catch (e) {
    const hit = await cache.match(req.mode === 'navigate' ? '/' : req, { ignoreSearch: true });
    return hit || Response.error();
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(CDN);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
  return res;
}
