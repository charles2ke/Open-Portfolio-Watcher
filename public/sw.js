/*
 * Offline shell. Keeps the page and its own files available without a network.
 * Everything is network-first, so a new deployment is picked up on the next load.
 * API responses are never stored: only page loads and the site's static files are.
 */
const CACHE = 'portfolio-watcher-shell'
const SHELL = new URL('./', self.location.href).href
const STATIC = ['favicon.svg', 'manifest.webmanifest'].map((path) => new URL(path, SHELL).href)
const STATIC_TYPES = ['script', 'style', 'image', 'font', 'manifest']

/** Stores the page with the files it needs and drops files from older builds. */
async function storeShell(response) {
  const html = await response.clone().text()
  const assets = [...html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)].map((match) => new URL(match[1], SHELL).href)
  if (assets.length === 0) return
  const cache = await caches.open(CACHE)
  const wanted = [...STATIC, ...assets]
  for (const url of wanted) if (!(await cache.match(url))) await cache.add(url)
  await cache.put(SHELL, response)
  for (const request of await cache.keys()) {
    if (request.url !== SHELL && !wanted.includes(request.url)) await cache.delete(request)
  }
}

self.addEventListener('install', (event) => {
  self.skipWaiting()
  event.waitUntil(fetch(SHELL, { cache: 'no-cache' }).then(storeShell))
})

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok && url.href.split(/[?#]/)[0] === SHELL) {
            event.waitUntil(storeShell(response.clone()).catch(() => undefined))
          }
          return response
        })
        .catch(async () => (await caches.match(SHELL)) ?? Response.error()),
    )
  } else if (STATIC_TYPES.includes(request.destination)) {
    event.respondWith(fetch(request).catch(async () => (await caches.match(request.url)) ?? Response.error()))
  }
})
