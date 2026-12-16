/* Nikkoh ERP Web Push & App Badge Service Worker */
const NIKKOH_SW_VERSION = 'nikkoh-sw-v2';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

function sanitizeTargetUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '/';
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return '/';
  return trimmed;
}

function updateBadgeFromWorker(badgeCount) {
  if (typeof badgeCount !== 'number' || !Number.isFinite(badgeCount)) {
    return Promise.resolve();
  }
  try {
    if (badgeCount > 0 && self.navigator && typeof self.navigator.setAppBadge === 'function') {
      return self.navigator.setAppBadge(Math.round(badgeCount)).catch(() => {});
    }
    if (badgeCount <= 0 && self.navigator && typeof self.navigator.clearAppBadge === 'function') {
      return self.navigator.clearAppBadge().catch(() => {});
    }
  } catch {
    // Ignore unsupported badge API
  }
  return Promise.resolve();
}

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'SET_APP_BADGE') {
    event.waitUntil(updateBadgeFromWorker(Number(data.count || 0)));
  } else if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'Nikkoh ERP · Thông báo mới',
    body: 'Bạn có đầu việc mới cần xử lý trong hệ thống Nikkoh ERP.',
    tag: 'nikkoh-push',
    url: '/',
    badgeCount: undefined,
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = {
        title: parsed.title || payload.title,
        body: parsed.body || parsed.message || payload.body,
        tag: parsed.tag || parsed.id || payload.tag,
        url: sanitizeTargetUrl(parsed.url || '/'),
        badgeCount:
          typeof parsed.badgeCount === 'number' && Number.isFinite(parsed.badgeCount)
            ? parsed.badgeCount
            : undefined,
      };
    } catch {
      try {
        const text = event.data.text();
        if (text) payload.body = text;
      } catch {
        // Ignore empty push payload
      }
    }
  }

  const showPromise = self.registration.showNotification(payload.title, {
    body: payload.body,
    tag: payload.tag,
    renotify: true,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    vibrate: [200, 100, 200],
    data: { url: payload.url },
  });

  const badgePromise = updateBadgeFromWorker(payload.badgeCount);
  event.waitUntil(Promise.all([showPromise, badgePromise]));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = sanitizeTargetUrl(
    (event.notification.data && event.notification.data.url) || '/'
  );

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          try {
            client.postMessage({ type: 'NIKKOH_OPEN_URL', url: targetUrl });
            if (targetUrl !== '/' && 'navigate' in client) {
              await client.navigate(targetUrl).catch(() => {});
            }
          } catch {
            // Ignore navigation restrictions
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});

self.addEventListener('fetch', (event) => {
  // Chỉ pass-through chuẩn để đáp ứng tiêu chí PWA installable mà không cache nhầm dữ liệu Supabase/API
  if (event.request.method !== 'GET') return;
  const reqUrl = new URL(event.request.url);
  if (reqUrl.origin !== self.location.origin || reqUrl.pathname.startsWith('/api/')) {
    return;
  }
});
