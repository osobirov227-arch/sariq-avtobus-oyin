// Offline support: the page itself is fetched fresh when online (so updates arrive), every game file is
// kept in a cache after its first load, so the game also starts with no internet. Server API calls are
// never cached.
const CACHE = 'sariq-avtobus-79f16e5fd8';
const PRECACHE = ["./", "game_config.json", "index.html", "manifest.webmanifest", "static/css/style.css", "static/icon-192.png", "static/icon-512.png", "static/icon-maskable.png", "static/icon.png", "static/js/audio.js", "static/js/bus.js", "static/js/environment.js", "static/js/main.js", "static/js/missions.js", "static/js/people.js", "static/js/students.js", "static/js/textures.js", "static/js/touch.js", "static/js/traffic.js", "static/js/ui.js", "static/js/world.js", "static/textures/asphalt.jpg", "static/textures/brick_d.jpg", "static/textures/denim_d.jpg", "static/textures/faces_adults.webp", "static/textures/faces_kids.webp", "static/textures/g_hoodie_d.jpg", "static/textures/g_jacket_d.jpg", "static/textures/g_shirt_d.jpg", "static/textures/g_sweater_d.jpg", "static/textures/ground_d.jpg", "static/textures/hair_d.jpg", "static/textures/jersey_d.jpg", "static/textures/keyart.jpg", "static/textures/knit_d.jpg", "static/textures/rock.jpg", "static/textures/roof_d.jpg", "static/textures/sidewalk.jpg", "static/textures/siding_d.jpg", "static/vendor/addons/objects/Sky.js", "static/vendor/addons/utils/BufferGeometryUtils.js", "static/vendor/three.module.js"]; // filled in by build_web.py with every game file, so one visit is enough for offline play

self.addEventListener('install', (e) => e.waitUntil(
  caches.open(CACHE).then((c) => Promise.all(PRECACHE.map((u) => c.add(u).catch(() => {})))).then(() => self.skipWaiting())
));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((r) => { const c = r.clone(); caches.open(CACHE).then((ca) => ca.put(req, c)); return r; })
      .catch(() => caches.match(req).then((r) => r || caches.match('./'))));
    return;
  }
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((r) => {
    if (r.ok) { const c = r.clone(); caches.open(CACHE).then((ca) => ca.put(req, c)); }
    return r;
  })));
});
