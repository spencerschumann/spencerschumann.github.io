// Service worker for the Pixelogic PCB PWA.
//
// Caching goal (per the app's priority): always load the LATEST version when
// online, while still working offline. So the fetch strategy is
// network-first — every navigation and same-origin GET tries the network
// first and only falls back to the cache when the network fails. The cache
// is refreshed from each successful network response, so an offline visit
// serves whatever the last online visit fetched, not a frozen snapshot.
//
// The build (vite.config.ts) fills in the version and the list of files to
// keep. Each release gets its own cache, and `activate` purges those of older
// ones, and only those: other apps on this origin keep caches of their own.

const VERSION = '44b48e147118';
const PRECACHE = [
    "./",
    "./assets/index-CQ_3bk1J.js",
    "./assets/index-CVW1bQMw.css",
    "./assets/verify-worker-Ci-OsQUe.js",
    "./favicon-32.png",
    "./favicon-64.png",
    "./icon-192.png",
    "./icon-512.png",
    "./icon-maskable-512.png",
    "./index.html",
    "./manifest.webmanifest"
];
const CACHE_PREFIX = 'pixelogic-pcb-';
const CACHE_NAME = `${CACHE_PREFIX}${VERSION}`;

// A server's Vary must not hide a file from offline: one kept without an Origin
// header is the same file to a <script crossorigin> that asks with one.
const held = (req) => caches.match(req, { ignoreVary: true });

self.addEventListener('install', (event) => {
    // Precache the shell so the very first offline load works, but don't
    // skipWaiting automatically — the page decides when to activate an update
    // (see pwa.ts) so it never swaps out mid-edit without warning.
    event.waitUntil(
        caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE)).catch(() => { })
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        const keys = await caches.keys();
        const old = keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME);
        await Promise.all(old.map((k) => caches.delete(k)));
        await self.clients.claim();
    })());
});

self.addEventListener('message', (event) => {
    if (event.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    if (new URL(req.url).origin !== self.location.origin) return;

    event.respondWith((async () => {
        try {
            // 'no-store' keeps the HTTP cache out of the way. Without it the
            // network-first fetch can be answered from the browser's own
            // cache — GitHub Pages serves these files with a max-age — so
            // "tried the network" would quietly mean "read a stale copy".
            // Offline still works: this throws, and the catch serves the
            // Cache Storage copy below.
            const fresh = await fetch(req, { cache: 'no-store' });
            // Cache a copy of every good response so offline has the latest.
            if (fresh && fresh.status === 200 && fresh.type === 'basic') {
                const cache = await caches.open(CACHE_NAME);
                cache.put(req, fresh.clone());
                return fresh;
            }
            // A page left open across a release can still ask for its own
            // hashed files, which that release took away from the site.
            return (await held(req)) || fresh;
        } catch (err) {
            const cached = await held(req);
            if (cached) return cached;
            if (req.mode === 'navigate') {
                const shell = await held('./index.html');
                if (shell) return shell;
            }
            throw err;
        }
    })());
});
