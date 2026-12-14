// Uygulama dosyaları önbellekten (çevrimdışı açılır); veri dosyaları önce ağdan, olmazsa önbellekten.
const VER = 'portfoy-v51';
const SHELL = ['./', 'index.html', 'app.css', 'js/app.js', 'js/calc.js', 'js/data.js', 'js/store.js', 'js/chart.js', 'js/backup.js', 'js/track.js', 'js/olcer.js', 'js/yorum.js', 'js/simge.js', 'js/agent.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-180.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VER).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
// Piyasa verisi ayrı önbellekte durur: uygulama güncellenince silinmez, ağ olmazsa son başarılı veri kullanılır
const DATA = 'portfoy-data';
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VER && k !== DATA).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Her şey önce ağdan: veri günceldir, uygulama güncellemesi hemen gelir; çevrimdışıysa önbellek
  if (url.pathname.includes('/data/')) {
    e.respondWith(
      fetch(e.request, { cache: 'no-cache' }).then((res) => {
        if (!res.ok) throw new Error(String(res.status));
        const copy = res.clone(); caches.open(DATA).then((c) => c.put(e.request, copy));
        return res;
      }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || Response.error()))
    );
    return;
  }
  e.respondWith(
    // cache: 'no-cache' → tarayıcının HTTP önbelleği atlanır, yeni sürüm hemen gelir
    fetch(e.request, { cache: 'no-cache' }).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VER).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html')))
  );
});
