/* Groon service worker: fresh app shell + notifications.
   Relative paths only — GitHub Pages serves under /tcapp-/.
   Bump CACHE on every release that must evict old shells. */
const CACHE = 'groon-v0.19.0'
const SHELL = ['./manifest.json', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png', './icons/groon-icon.png']

self.addEventListener('install', (event) => {
  // Activate immediately; never wait for old tabs to close.
  self.skipWaiting()
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL).catch(() => undefined)),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting()
})

async function networkFirst(request) {
  try {
    // no-store: bypass GitHub Pages / iOS HTTP cache so a new deploy's
    // index.html (with new hashed asset names) is picked up at once.
    const response = await fetch(request, { cache: 'no-store' })
    if (response.ok) {
      const copy = response.clone()
      const cache = await caches.open(CACHE)
      await cache.put('./index.html', copy)
    }
    return response
  } catch {
    const cached = await caches.match('./index.html')
    if (cached) return cached
    throw new Error('offline and no cached shell')
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request)
  if (cached) return cached
  const response = await fetch(request)
  if (response.ok) {
    const copy = response.clone()
    const cache = await caches.open(CACHE)
    await cache.put(request, copy)
  }
  return response
}

async function staleWhileRevalidate(request) {
  const cached = await caches.match(request)
  const network = fetch(request)
    .then(async (response) => {
      if (response.ok) {
        const copy = response.clone()
        const cache = await caches.open(CACHE)
        await cache.put(request, copy)
      }
      return response
    })
    .catch(() => cached)
  return cached || network
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  // Only same-origin app shell/assets; API/socket traffic goes to network.
  if (url.origin !== self.location.origin) return

  const isShell =
    request.mode === 'navigate' ||
    url.pathname.endsWith('/') ||
    url.pathname.endsWith('/index.html') ||
    url.pathname.endsWith('/manifest.json')
  if (isShell) {
    event.respondWith(networkFirst(request))
    return
  }
  // Vite hashed bundles are immutable: cache-first is safe and fast.
  if (url.pathname.includes('/assets/')) {
    event.respondWith(cacheFirst(request))
    return
  }
  event.respondWith(staleWhileRevalidate(request))
})

// v0.12.2 (M6) — 알림 클릭 이동 주소는 같은 오리진·앱 스코프 안의 상대경로만 허용한다.
function safeNotificationTarget(raw) {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (!value) return './'
  try {
    const scope = self.registration.scope
    const resolved = new URL(value, scope)
    if (resolved.origin !== self.location.origin) return './'
    if (!resolved.href.startsWith(scope)) return './'
    return `${resolved.pathname}${resolved.search}${resolved.hash}`
  } catch {
    return './'
  }
}

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { body: event.data ? event.data.text() : '' }
  }
  const title = data.title || 'Groon'
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '새 타점이 올라왔어요',
      icon: './icons/icon-192.png',
      badge: './icons/icon-192.png',
      tag: data.tag || 'chartmate',
      data: { url: safeNotificationTarget(data.url) },
    }),
  )
})

// v0.17.3 — 알림 클릭 시 열려 있는 창에 알림 신호를 보내고(피드 즉시 재조회) 포커스한다.
// 열린 창이 없을 때만 새 창을 연다.
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = safeNotificationTarget(event.notification.data && event.notification.data.url)
  const message = {
    type: 'GROON_PUSH_OPEN',
    url: target,
    tag: event.notification.tag || null,
  }
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      const client = clients.find((c) => 'focus' in c) || clients[0]
      if (client) {
        try {
          client.postMessage(message)
        } catch {
          /* 창이 닫히는 중이면 무시 */
        }
        if ('focus' in client) return client.focus()
        return undefined
      }
      return self.clients.openWindow(target)
    }),
  )
})
