// TZChat Service Worker: Offline App Shell Caching + Real OS Push Notifications
const CACHE_NAME = "tzchat-shell-v3";
const APP_SHELL = ["/", "/index.html", "/manifest.json", "/tz-icon.svg", "/tz-icon-192.png", "/tz-badge-96.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Network-first for API & navigation, cache fallback when offline
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/ws/")) return;

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).catch(() => caches.match("/index.html"))
    );
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
  }
});

// Handle server-sent Web Push notifications (Android/Desktop notification shade)
self.addEventListener("push", (event) => {
  let payload = { title: "TZChat", body: "You have a new message", url: "/messages" };
  try {
    if (event.data) payload = { ...payload, ...event.data.json() };
  } catch {
    if (event.data) payload.body = event.data.text();
  }
  event.waitUntil(
    self.registration.showNotification(payload.title || "TZChat", {
      body: payload.body || "New message",
      icon: "/tz-icon-192.png",
      badge: "/tz-badge-96.png",
      tag: payload.conversation_id ? `tzchat-conv-${payload.conversation_id}` : "tzchat-notif",
      renotify: true,
      data: { url: payload.url || "/messages" },
    })
  );
});

// Focus or open the exact conversation when the user taps a notification
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || "/messages";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          client.focus();
          client.navigate(targetUrl).catch(() => {});
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
