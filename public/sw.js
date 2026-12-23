/* Second Brain AI service worker — app shell + offline fallback + Web Push.
   Deliberately never caches Supabase API traffic or auth. */
const VERSION = "second-brain-v7";
const PRECACHE = [
  "/offline.html",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Supabase, Google, analytics
  if (url.pathname.startsWith("/auth/")) return;

  // Navigations: network first, fall back to an offline page.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {});
          return res;
        })
        .catch(async () => {
          const cached = await caches.match(req);
          return cached || caches.match("/offline.html");
        })
    );
    return;
  }

  // Static assets: cache first, refresh in background.
  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    /\.(css|js|png|jpg|jpeg|svg|webp|woff2?|ico)$/.test(url.pathname)
  ) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const network = fetch(req)
          .then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {});
            }
            return res;
          })
          .catch(() => cached);
        return cached || network;
      })
    );
  }
});

// -- Web Push ------------------------------------------------
const TOKEN_DB = "second-brain-push";
const TOKEN_STORE = "rotate-tokens";

function safeNotificationUrl(raw) {
  const fallback = "/my-day";
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  try {
    const url = new URL(raw, self.location.origin);
    if (url.origin !== self.location.origin) return fallback;
    return (url.pathname || "/") + url.search + url.hash;
  } catch {
    return fallback;
  }
}

function openTokenDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(TOKEN_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(TOKEN_STORE)) {
        db.createObjectStore(TOKEN_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Token storage unavailable"));
  });
}

async function getRotationToken(endpoint) {
  const db = await openTokenDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(TOKEN_STORE, "readonly");
      const req = tx.objectStore(TOKEN_STORE).get(endpoint);
      req.onsuccess = () => resolve(typeof req.result === "string" ? req.result : null);
      req.onerror = () => reject(req.error || new Error("Token read failed"));
    });
  } finally {
    db.close();
  }
}

async function putRotationToken(endpoint, token) {
  const db = await openTokenDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(TOKEN_STORE, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("Token write failed"));
      tx.onabort = () => reject(tx.error || new Error("Token write aborted"));
      tx.objectStore(TOKEN_STORE).put(token, endpoint);
    });
  } finally {
    db.close();
  }
}

async function deleteRotationToken(endpoint) {
  const db = await openTokenDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(TOKEN_STORE, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("Token delete failed"));
      tx.onabort = () => reject(tx.error || new Error("Token delete aborted"));
      tx.objectStore(TOKEN_STORE).delete(endpoint);
    });
  } finally {
    db.close();
  }
}

self.addEventListener("push", (event) => {
  let data = { title: "Second Brain AI", body: "You have tasks waiting.", url: "/my-day" };
  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed === "object") data = { ...data, ...parsed };
    }
  } catch {
    if (event.data) data.body = event.data.text();
  }

  const title = typeof data.title === "string" && data.title.trim() ? data.title.trim() : "Second Brain AI";
  const body = typeof data.body === "string" && data.body.trim() ? data.body.trim() : "You have tasks waiting.";
  const tag = typeof data.tag === "string" && data.tag.trim() ? data.tag.trim() : "second-brain-ai";
  const url = safeNotificationUrl(data.url);

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/icons/icon-192.png",
      badge: "/icons/favicon-32.png",
      tag,
      renotify: true,
      data: { url },
      vibrate: [90, 40, 90],
      actions: [{ action: "open", title: "Open Second Brain AI" }]
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = safeNotificationUrl(event.notification.data && event.notification.data.url);
  event.waitUntil(
    (async () => {
      const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of list) {
        try {
          if (new URL(client.url).origin !== self.location.origin) continue;
        } catch {
          continue;
        }
        if ("focus" in client) {
          try {
            const focused = await client.focus();
            if ("navigate" in client) {
              try {
                await client.navigate(target);
              } catch {
                /* keep the focused window if navigation is unavailable */
              }
            }
            return focused || undefined;
          } catch {
            /* try the next window */
          }
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target);
      return undefined;
    })()
  );
});

self.addEventListener("pushsubscriptionchange", (event) => {
  const oldSub = event.oldSubscription;
  if (!oldSub) return;
  event.waitUntil(
    (async () => {
      const token = await getRotationToken(oldSub.endpoint).catch(() => null);
      if (!token) return;

      let newSub = event.newSubscription;
      if (!newSub) {
        const key = oldSub.options && oldSub.options.applicationServerKey;
        if (!key) return;
        try {
          newSub = await self.registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: key
          });
        } catch {
          return;
        }
      }

      const json = typeof newSub.toJSON === "function" ? newSub.toJSON() : null;
      if (!json || !json.endpoint || !json.keys || !json.keys.p256dh || !json.keys.auth) return;

      const res = await fetch("/api/push/resubscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          oldEndpoint: oldSub.endpoint,
          token,
          endpoint: json.endpoint,
          keys: json.keys,
          userAgent: self.navigator ? self.navigator.userAgent : ""
        })
      });
      if (!res.ok) return;

      await putRotationToken(json.endpoint, token).catch(() => {});
      await deleteRotationToken(oldSub.endpoint).catch(() => {});
    })().catch(() => {})
  );
});
