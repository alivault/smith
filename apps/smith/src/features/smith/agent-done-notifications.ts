export type DesktopNotificationPermission =
  | NotificationPermission
  | "unsupported"

export function getDesktopNotificationPermission(): DesktopNotificationPermission {
  if (typeof Notification === "undefined") {
    return "unsupported"
  }

  return Notification.permission
}

export async function requestDesktopNotificationPermission() {
  if (typeof Notification === "undefined") {
    return "unsupported" as const
  }

  const result = Notification.requestPermission()
  return typeof result === "string" ? result : await result
}
