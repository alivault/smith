import { buildHubRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { isTouchOnlyDevice } from "@/features/smith/keyboard-shortcuts"

/** Web Push needs a service worker, the Push API, and HTTPS or localhost. */
export function pushSupported() {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  )
}

function keyBytes(base64: string) {
  const padded = `${base64}${"=".repeat((4 - (base64.length % 4)) % 4)}`
    .replace(/-/g, "+")
    .replace(/_/g, "/")
  const raw = window.atob(padded)
  return Uint8Array.from(raw, (char) => char.charCodeAt(0))
}

async function registration() {
  return navigator.serviceWorker.register("/sw.js")
}

/**
 * Whether this browser has a push subscription. It checks only the browser,
 * so it does not register the service worker or ask the server.
 */
export async function hasPushSubscription() {
  if (!pushSupported()) return false
  try {
    const worker = await navigator.serviceWorker.getRegistration()
    return Boolean(await worker?.pushManager.getSubscription())
  } catch {
    return false
  }
}

/** Whether this browser gets push notifications from this server. */
export async function pushEnabled(viewerContextId: string) {
  if (!pushSupported()) return false
  const existing = await (await registration()).pushManager.getSubscription()
  if (!existing) return false
  const status = await fetchJson<{ subscribed?: boolean }>(
    buildHubRequestUrl("/api/push/key", {
      contextId: viewerContextId,
      searchParams: { endpoint: existing.endpoint },
    })
  )
  return Boolean(status.subscribed)
}

/** A short name for a browser, for example "Chrome on Linux". */
export function browserLabel(userAgent: string) {
  const browser = /Edg\//.test(userAgent)
    ? "Edge"
    : /Firefox\//.test(userAgent)
      ? "Firefox"
      : /Chrome\//.test(userAgent)
        ? "Chrome"
        : /Safari\//.test(userAgent)
          ? "Safari"
          : "Browser"
  const system = /iPhone|iPad/.test(userAgent)
    ? "iOS"
    : /Android/.test(userAgent)
      ? "Android"
      : /Mac OS X/.test(userAgent)
        ? "macOS"
        : /Windows/.test(userAgent)
          ? "Windows"
          : /Linux/.test(userAgent)
            ? "Linux"
            : ""
  return system ? `${browser} on ${system}` : browser
}

/**
 * Whether this browser runs on a phone or a tablet. iPadOS Safari sends the
 * user agent of a Mac, so its touch points tell.
 */
export function isMobileBrowser() {
  const userAgent = navigator.userAgent
  return (
    isTouchOnlyDevice() ||
    /iPhone|iPad|iPod|Android|Mobile/.test(userAgent) ||
    (/Macintosh/.test(userAgent) && navigator.maxTouchPoints > 1)
  )
}

export type PushDevice = {
  endpoint: string
  label?: string
  origin?: string
  addedAt: number
}

/** A device of the native iOS app: the hub shows only the token's end. */
export type ApnsDevice = {
  id: string
  label?: string
  environment: "development" | "production"
  bundleId?: string
  addedAt: number
  tokenSuffix: string
}

/** The devices that get push notifications from the hub. */
export async function listPushDevices(viewerContextId: string) {
  const { devices, apnsDevices } = await fetchJson<{
    devices: PushDevice[]
    apnsDevices?: ApnsDevice[]
  }>(buildHubRequestUrl("/api/push/devices", { contextId: viewerContextId }))
  return { devices, apnsDevices: apnsDevices ?? [] }
}

export type ApnsStatus = {
  configured: boolean
  keyId?: string
  teamId: string
  bundleId: string
  error?: string
  devices: number
}

/** Whether the hub has an APNs key for the iOS app. */
export async function apnsStatus(viewerContextId: string) {
  return fetchJson<ApnsStatus>(
    buildHubRequestUrl("/api/push/apns/status", { contextId: viewerContextId })
  )
}

/** Stop push notifications to an iOS device. */
export async function removeApnsDevice(viewerContextId: string, id: string) {
  await fetchJson(
    buildHubRequestUrl("/api/push/apns/unregister", {
      contextId: viewerContextId,
    }),
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id }),
    }
  )
}

/** Whether a computer is active now (server/src/services/presence.ts). */
export type PresenceStatus = {
  /** The computers (pages) that are active now. */
  active: number
  /** When a computer was last active; 0 for never. */
  lastActiveAt: number
}

export async function presenceStatus(viewerContextId: string) {
  return fetchJson<PresenceStatus>(
    buildHubRequestUrl("/api/presence", { contextId: viewerContextId })
  )
}

/** The answer of `/api/push/test`: the counts of each channel. */
export type PushTestResult = {
  delivered: number
  webPush: { sent: number; failed: number; removed: number }
  apns?: { sent: number; failed: number; removed: number; errors: string[] }
  ntfy?: { sent: number; error?: string }
}

/** Send a test notification to every device. */
export async function sendTestPush(viewerContextId: string) {
  return fetchJson<PushTestResult>(
    buildHubRequestUrl("/api/push/test", { contextId: viewerContextId }),
    { method: "POST" }
  )
}

/** The endpoint of this browser's subscription, if it has one. */
export async function currentPushEndpoint() {
  if (!pushSupported()) return undefined
  try {
    const worker = await navigator.serviceWorker.getRegistration()
    return (await worker?.pushManager.getSubscription())?.endpoint
  } catch {
    return undefined
  }
}

/** Stop push notifications to a device. */
export async function removePushDevice(
  viewerContextId: string,
  endpoint: string
) {
  await fetchJson(
    buildHubRequestUrl("/api/push/unsubscribe", { contextId: viewerContextId }),
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ endpoint }),
    }
  )
}

export async function enablePush(viewerContextId: string) {
  if (!pushSupported())
    throw new Error(
      "This browser cannot get push notifications here. Use HTTPS (for example Tailscale Serve) or localhost."
    )
  const permission = await Notification.requestPermission()
  if (permission !== "granted")
    throw new Error("The browser does not allow notifications for Smith.")
  const { publicKey } = await fetchJson<{ publicKey: string }>(
    buildHubRequestUrl("/api/push/key", { contextId: viewerContextId })
  )
  const worker = await registration()
  const subscription =
    (await worker.pushManager.getSubscription()) ??
    (await worker.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(publicKey),
    }))
  await fetchJson(
    buildHubRequestUrl("/api/push/subscribe", { contextId: viewerContextId }),
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        subscription: subscription.toJSON(),
        label: browserLabel(navigator.userAgent),
        origin: window.location.origin,
        // The server keeps one subscription for each browser.
        userAgent: navigator.userAgent,
        // The hub skips phones and tablets while a computer is active.
        mobile: isMobileBrowser(),
      }),
    }
  )
}

export async function disablePush(viewerContextId: string) {
  if (!pushSupported()) return
  const subscription = await (
    await registration()
  ).pushManager.getSubscription()
  if (!subscription) return
  await fetchJson(
    buildHubRequestUrl("/api/push/unsubscribe", { contextId: viewerContextId }),
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    }
  )
  await subscription.unsubscribe()
}
