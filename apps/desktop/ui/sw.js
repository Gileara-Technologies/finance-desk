"use strict";

// Centra's service worker, for lock-screen notices in the web app. A push carries no content: the
// worker fetches the newest unread notice itself, signed in as this person, and shows it.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  event.waitUntil((async () => {
    let title = "Centra";
    let body = "Something in Centra needs you.";
    let link = "/hub.html";
    try {
      const res = await fetch("/api/notifications", { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        const next = (data.notifications || []).find((n) => !n.read);
        if (next) {
          title = next.title;
          body = next.body || "";
          link = next.link ? `/${String(next.link).replace(/^\/+/, "")}` : link;
        }
      }
    } catch {
      /* show the plain notice */
    }
    await self.registration.showNotification(title, { body, icon: "/app-icon-192.png", badge: "/app-icon-192.png", tag: "centra-notice", renotify: true, data: { link } });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const link = (event.notification.data && event.notification.data.link) || "/hub.html";
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of open) {
      if ("focus" in c) {
        await c.navigate(link).catch(() => undefined);
        return c.focus();
      }
    }
    return self.clients.openWindow(link);
  })());
});
