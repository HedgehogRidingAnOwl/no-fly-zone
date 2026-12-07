// sw.js: makes No-Fly Zone installable and playable offline.
// Game files are network-first: online you always get the latest push, offline you get the last copy.
// The supabase-js library and fonts are versioned URLs, so they're cache-first.
// Supabase itself (sign-in, leaderboard, saves) is never cached.
const CACHE = 'nfz-v4';
const SHELL = ['./', 'index.html', 'config.js', 'manifest.webmanifest', 'css/style.css',
  'js/data.js', 'js/rng.js', 'js/hex.js', 'js/map.js', 'js/network.js', 'js/towers.js', 'js/drones.js', 'js/crews.js',
  'js/game.js', 'js/replay.js', 'js/tower-icons.js', 'js/render.js', 'js/ui.js', 'js/fx.js', 'js/vfx.js', 'js/online.js', 'js/main.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png'];
const LIBS = ['https://cdn.jsdelivr.net/', 'https://fonts.googleapis.com/', 'https://fonts.gstatic.com/'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'no-cache' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    if (url.pathname.endsWith('/sw.js')) return;
    e.respondWith(networkFirst(req, url));
  } else if (LIBS.some(p => req.url.startsWith(p))) {
    e.respondWith(cacheFirst(req));
  } // anything else (Supabase, Discord) goes straight to the network
});

// Online: revalidate with the server (cheap 304s) so a push shows up on the next launch. Offline or very slow: the cached copy.
async function networkFirst(req, url) {
  const cache = await caches.open(CACHE);
  const key = url.search ? url.origin + url.pathname : req; // sign-in returns with ?code=...: still the same page
  const net = fetch(req, { cache: 'no-cache' }).then(res => {
    if (res.ok && res.type === 'basic') cache.put(key, res.clone());
    return res;
  });
  const slow = new Promise(r => setTimeout(r, 4000));
  try {
    const res = await Promise.race([net, slow.then(() => null)]);
    if (res) return res;
  } catch (err) { /* offline: fall through to the cache */ }
  const hit = await cache.match(key, { ignoreSearch: true }) || (req.mode === 'navigate' && await cache.match('index.html'));
  if (hit) return hit;
  return net; // nothing cached: wait for the network after all
}

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
  return res;
}
