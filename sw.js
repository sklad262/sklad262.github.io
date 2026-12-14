// Офлайн-копия: сначала сеть (чтобы обновления приходили сразу), без сети — сохранённые файлы.
const CACHE = 'ostatok-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const own = e.request.url.startsWith(self.location.origin);
  if (!own && !e.request.url.startsWith('https://rsms.me/inter/')) return;
  const net = own ? fetch(e.request.url, { cache: 'no-cache' }) : fetch(e.request);
  e.respondWith(net.then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});
