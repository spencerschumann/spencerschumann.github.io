// Offline copy of the app. Each release has a cache of its own, filled in one go, so files of two
// releases never mix. Bump VERSION (and the one in app.js) with every release.
const VERSION = 'pocket-1.1.0';
const FILES = [
  './', './index.html', './style.css', './manifest.json',
  './app.js', './audio.js', './ear.js', './fingerboard.js', './glyphs.js', './notation.js', './notes.js',
  './patterns.js', './rhythm.js', './store.js', './timing.js', './tunes.js', './ui.js', './util.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/maskable-512.png',
];
/** Fetch everything under names of this release's own: under the plain ones the host may serve the last release for a while. */
async function fill() {
  const got = await Promise.all(FILES.map((f) => fetch(f + '?' + VERSION, { cache: 'reload' })));
  if (got.some((r) => !r.ok)) throw new Error('Incomplete');
  const cache = await caches.open(VERSION);
  await Promise.all(got.map((r, i) => cache.put(FILES[i], r)));
}

self.addEventListener('install', (e) => e.waitUntil(fill()));

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('pocket-') && k !== VERSION) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('message', (e) => {
  if (e.data === 'take-over') self.skipWaiting();
  // Other apps on this origin may clear caches that aren't theirs: put ours back.
  if (e.data === 'repair') e.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    for (const f of FILES) if (!(await cache.match(f))) return fill();
  })().catch(() => { /* offline: next time */ }));
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    return (await cache.match(e.request, { ignoreSearch: true, ignoreVary: true })) ?? fetch(e.request);
  })());
});
