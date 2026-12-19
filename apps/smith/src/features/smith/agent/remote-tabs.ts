import { hubUrl } from "@/lib/smith/machine"

export type RemoteExtension = {
  id: string
  name: string
  connected: boolean
  remoteTabs?: boolean
}
export type TabTarget = { machineId: string; agentId: string }
export type RemoteTab = { id: string; title: string; origin: string }
export type TabList = {
  request: TabTarget & { title: string; reason: string; at: number }
  tabs: RemoteTab[]
}

export function trustedHub({ protocol, hostname }: URL) {
  return (
    protocol === "https:" ||
    (protocol === "http:" &&
      (hostname === "localhost" ||
        hostname === "[::1]" ||
        (hostname.startsWith("127.") && /^127\.\d+\.\d+\.\d+$/.test(hostname))))
  )
}

function checkHub() {
  if (!trustedHub(new URL(window.location.origin)))
    throw new Error(
      "Open Smith over HTTPS or localhost for remote tab sharing."
    )
}

// localStorage already isolates hub origins. Never put tokens or tab snapshots
// in machine storage, query keys, mutation state, or conversation data.
function key(id: string) {
  checkHub()
  return `smith:remote-tabs:${id}`
}

function tokenFor(id: string) {
  const token = localStorage.getItem(key(id))
  return token && /^[a-f0-9]{64}$/.test(token) ? token : undefined
}

export function isPaired(id: string) {
  return Boolean(tokenFor(id))
}

export function forgetPairing(id: string) {
  localStorage.removeItem(key(id))
}

type Action =
  | { action: "pair"; code: string }
  | ({ action: "list" } & TabTarget)
  | ({ action: "share"; at: number; tabId: string } & TabTarget)

async function request<T>(
  body?: Action & { extensionId: string; token: string }
): Promise<T> {
  checkHub()
  const path = body
    ? hubUrl("/api/browser/extensions/remote")
    : hubUrl("/api/browser/extensions")
  const response = await fetch(new URL(path, window.location.origin), {
    mode: "same-origin",
    redirect: "error",
    cache: "no-store",
    ...(body && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  })
  const data = (await response.json().catch(() => null)) as T & {
    ok?: boolean
    error?: string
    message?: string
  }
  if (!response.ok || !data?.ok) {
    const message = data?.error || data?.message
    if (
      typeof message === "string" &&
      !(body && message.includes(body.token)) &&
      !(body?.action === "pair" && message.includes(body.code))
    )
      throw new Error(message)
    throw new Error("Remote tab sharing failed. Refresh and try again.")
  }
  return data
}

export async function remoteExtensions() {
  const data = await request<{ extensions: RemoteExtension[] }>()
  return data.extensions
}

export async function pairDevice(extensionId: string, code: string) {
  checkHub()
  if (!/^\d{8}$/.test(code))
    throw new Error("Enter the eight digits from Chrome.")
  const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("")
  await request({ action: "pair", extensionId, token, code })
  localStorage.setItem(key(extensionId), token)
}

function pairedToken(id: string) {
  const token = tokenFor(id)
  if (!token) throw new Error("Pair this device again to see tabs.")
  return token
}

export async function listTabs(
  extensionId: string,
  { machineId, agentId }: TabTarget
) {
  const data = await request<TabList>({
    action: "list",
    extensionId,
    token: pairedToken(extensionId),
    machineId,
    agentId,
  })
  if (
    data.request.agentId !== agentId ||
    data.request.machineId !== machineId ||
    !Number.isFinite(data.request.at)
  )
    throw new Error("The request changed. Refresh and try again.")
  return {
    request: data.request,
    tabs: data.tabs.flatMap(({ id, title, origin }) => {
      const url = URL.parse(origin)
      if (!url || !["https:", "http:"].includes(url.protocol)) return []
      return [
        { id, title: title.split(/[?#]/)[0] || "Untitled", origin: url.origin },
      ]
    }),
  }
}

export async function shareTab(
  extensionId: string,
  { machineId, agentId, at }: TabList["request"],
  tabId: string
) {
  await request({
    action: "share",
    extensionId,
    token: pairedToken(extensionId),
    machineId,
    agentId,
    at,
    tabId,
  })
}
