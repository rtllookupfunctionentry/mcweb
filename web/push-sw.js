// The site's push service worker (Settings > Notifications turns it on). It
// has no fetch handler, so it changes nothing about how pages load; each
// game's own sw.js keeps its /games/<id>/ scope. A push carries no text: the
// newest unread notice is asked for with this browser's sign-in.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  event.waitUntil((async () => {
    // (already looking at the site: its own bell and toasts cover it; a browser still wants one shown, so it's silent)
    const open = (await self.clients.matchAll({ type: "window" })).some((c) => c.visibilityState === "visible");
    let notice = null;
    try {
      const res = await fetch("/api/push_latest", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", "x-launcher": "1" }, body: "{}" });
      if (res.ok) notice = (await res.json()).notice;
    } catch {}
    await self.registration.showNotification("Launcher", {
      body: notice?.text || "Something new is waiting.", icon: "/mcweb-icon.svg", tag: notice?.kind || "launcher",
      silent: open, data: { link: notice?.link || "#/library" },
    });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const link = String(event.notification.data?.link || "#/library");
  const url = new URL(link.startsWith("#") ? `/${link}` : "/", self.location.origin).href;
  event.waitUntil((async () => {
    for (const client of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) {
      if (new URL(client.url).pathname === "/") { await client.focus(); return client.navigate?.(url).catch(() => {}); }
    }
    return self.clients.openWindow(url);
  })());
});
