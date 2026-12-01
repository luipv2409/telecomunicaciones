// Service Worker auto-limpiante: elimina cachés antiguos (trace-min-v1) para evitar versiones congeladas
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (evento) => {
  evento.waitUntil(
    caches.keys()
      .then((nombres) => Promise.all(nombres.map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (evento) => {
  // Siempre priorizar la red para recibir despliegues nuevos de inmediato
  evento.respondWith(fetch(evento.request));
});
