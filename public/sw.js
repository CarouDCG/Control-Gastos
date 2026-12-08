// Service worker mínimo: guarda iconos y librerías para que carguen rápido.
// La app en sí siempre se pide al servidor (tus datos tienen que estar al día).
const CACHE = 'cg-v1';
const STATIC = ['icon-192.png', 'icon-512.png', 'manifest.webmanifest'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(STATIC)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
const OFFLINE = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sin conexión</title><body style="margin:0;background:#0e0b13;color:#f1ecf7;font:16px system-ui;display:grid;place-items:center;min-height:100vh;text-align:center;padding:24px"><div><h1 style="font:400 28px Georgia,serif">Sin conexión con tu servidor</h1><p style="color:#a79db5">Comprueba que estás conectado (o en la VPN de casa) y vuelve a intentarlo.</p><button onclick="location.reload()" style="min-height:44px;border-radius:12px;border:0;background:#a785ec;color:#140d1f;font:inherit;font-weight:600;padding:0 18px">Reintentar</button></div>';
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin !== location.origin) return;
  if (r.mode === 'navigate') {
    e.respondWith(fetch(r).catch(() => new Response(OFFLINE, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
    return;
  }
  if (/\/(icon-\d+\.png|manifest\.webmanifest|vendor\/.+\.js)$/.test(u.pathname)) {
    e.respondWith(caches.match(r).then((hit) => hit || fetch(r).then((res) => { if (res.ok) { const cp = res.clone(); caches.open(CACHE).then((c) => c.put(r, cp)); } return res; })));
  }
});
