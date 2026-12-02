/* =========================================================================
   Service worker: la app funciona sin internet una vez instalada.
   - Guarda en caché todos los archivos de la app (VERSION).
   - Al publicar cambios, SUBIR VERSION (y el ?v= de index.html): las tabletas
     descargan la versión nueva en segundo plano y la app muestra
     "Hay una versión nueva · Actualizar". Nada se pierde: el historial vive
     en IndexedDB, aparte de esta caché.
   ========================================================================= */
const VERSION = '2.7.4';
const CACHE = 'cubicacion-' + VERSION;
const ARCHIVOS = [
  './', 'index.html', 'estilos.css', 'app.js', 'cubicaje.js', 'estado.js', 'registro.js', 'nube.js', 'visor3d.js', 'graficos.js',
  'manifest.webmanifest', 'iconos/icono-192.png', 'iconos/icono-512.png', 'iconos/icono-maskable-512.png', 'iconos/apple-touch-icon.png',
  'logo-ccsn.png',
];
// opcionales: no se versionan (logo y configuración propios de cada instalación)
const OPCIONALES = ['logo.png', 'config.local.js'];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(ARCHIVOS.map(u => new Request(u, { cache: 'reload' })));
    await Promise.all(OPCIONALES.map(u => fetch(u, { cache: 'reload' }).then(r => r.ok && c.put(u, r)).catch(() => { })));
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('cubicacion-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

// la página pide activar la versión nueva (botón "Actualizar")
self.addEventListener('message', e => { if (e.data === 'activar') self.skipWaiting(); });

// primero la caché (rápido y sin señal); si no está, la red
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' ? await c.match('index.html') : null);
    if (hit) return hit;
    try { return await fetch(req); }
    catch (err) { return new Response('', { status: 504, statusText: 'Sin conexión' }); }
  })());
});
