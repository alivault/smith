// Use fixed, nonsensitive notification text even if a push is malformed. Never
// use a payload-supplied URL or include transcript text on the lock screen.
self.addEventListener("push", (event) => {
  let data
  try {
    data = event.data?.json()
  } catch {
    /* Non-JSON notifications use the generic fallback. */
  }
  const body = [
    "An agent finished a turn.",
    "An agent needs your input.",
    "This is a Smith test notification.",
  ].includes(data?.body)
    ? data.body
    : "Open Smith to see what changed."
  event.waitUntil(
    self.registration.showNotification("Smith", {
      body,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
    })
  )
})
self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window" })
      const existing = windows.find(
        (w) => new URL(w.url).origin === self.location.origin
      )
      if (existing) return existing.focus()
      return self.clients.openWindow("/")
    })()
  )
})
