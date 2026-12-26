// Shows what Smith's server says about an agent. Only the server can write a
// push for this browser. Still, a press only ever leads to an agent here.
const agentPath = /^\/at\/w\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const line = (value, fallback) =>
  typeof value === "string" && value.trim() ? value.slice(0, 200) : fallback
self.addEventListener("push", (event) => {
  let data
  try {
    data = event.data?.json()
  } catch {
    /* Something else: the words below. */
  }
  const path = agentPath.test(data?.path) ? data.path : undefined
  event.waitUntil(
    self.registration.showNotification(line(data?.title, "Smith"), {
      body: line(data?.body, "Open Smith to see what changed."),
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      // A newer notice about an agent takes the place of the one before.
      ...(typeof data?.tag === "string" && { tag: data.tag, renotify: true }),
      data: { path },
    })
  )
})
self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const given = event.notification.data?.path
  const path = agentPath.test(given) ? given : undefined
  event.waitUntil(
    (async () => {
      const windows = (
        await self.clients.matchAll({
          type: "window",
          includeUncontrolled: true,
        })
      ).filter((w) => new URL(w.url).origin === self.location.origin)
      const existing =
        windows.find((w) => w.focused) ??
        windows.find((w) => w.visibilityState === "visible") ??
        windows[0]
      if (!existing) return self.clients.openWindow(path ?? "/")
      // The page goes there itself (plugins/smith/notifications).
      if (path) existing.postMessage({ type: "smith:open", path })
      return existing.focus()
    })()
  )
})
