/*
 * Serves what was downloaded for offline play (src/lib/offline.ts), and nothing else: with no download everything comes from
 * the network as before. A page comes from the network when there is one. The API is never answered from here.
 */
const CACHE = 'playciv-offline'

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  // The download itself must reach the network, or an update would store the old copy again
  if (request.headers.has('x-playciv-download')) return
  if (url.pathname.startsWith('/api/') || url.pathname === '/version.json' || url.pathname === '/offline-files.json') return
  const saved = async (key) => (await caches.open(CACHE)).match(key, { ignoreSearch: true, ignoreVary: true })
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(async () => (await saved('/index.html')) ?? Response.error()))
  } else {
    event.respondWith(saved(request).then((found) => found ?? fetch(request)))
  }
})
