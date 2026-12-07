// Only the offline page is cached: panel data must always come fresh from the API.
const CACHE = "leadscope-v3";
const OFFLINE_URL = "/offline.html";

function safePath(value) {
  return typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//")
    ? value
    : "/threads";
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.add(new Request(OFFLINE_URL, { cache: "reload" })))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request).catch(() =>
      caches.open(CACHE).then((cache) => cache.match(OFFLINE_URL)),
    ),
  );
});

self.addEventListener("push", (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      payload = { body: event.data.text() };
    }
  }
  const title =
    typeof payload.title === "string" && payload.title.trim()
      ? payload.title.trim()
      : "LeadScope";
  const body = typeof payload.body === "string" ? payload.body : "";
  const url = safePath(payload.url);
  const tag =
    typeof payload.tag === "string" && payload.tag.trim()
      ? payload.tag.trim()
      : "leadscope";

  // WebKit on iOS revokes push subscriptions after silent pushes, so always show a notification.
  // `renotify: true` ensures stacked alerts on the same thread tag still alert on Android/Desktop.
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/icon-192.png",
      tag,
      renotify: true,
      data: { url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = safePath(event.notification.data?.url);
  const targetUrl = new URL(path, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then(async (clients) => {
        const match = clients.find(
          (client) =>
            new URL(client.url).origin === self.location.origin &&
            "focus" in client,
        );
        if (match) {
          try {
            const target =
              "navigate" in match && match.url !== targetUrl
                ? ((await match.navigate(targetUrl)) ?? match)
                : match;
            return await target.focus();
          } catch {
            return self.clients.openWindow(targetUrl);
          }
        }
        return self.clients.openWindow(targetUrl);
      }),
  );
});

self.addEventListener("pushsubscriptionchange", (event) => {
  const notifyClients = async () => {
    const clients = await self.clients.matchAll({
      type: "window",
      includeUncontrolled: true,
    });
    for (const client of clients) {
      client.postMessage({ type: "leadscope:push-subscription-changed" });
    }
  };
  if (event.newSubscription) {
    event.waitUntil(notifyClients());
    return;
  }
  const options = event.oldSubscription?.options;
  if (!options?.applicationServerKey) return;
  event.waitUntil(
    self.registration.pushManager
      .subscribe(options)
      .then(notifyClients)
      .catch(() => {}),
  );
});
