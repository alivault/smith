import type { CdpCommand, CdpMessage } from "./tab-session.ts"

export type TabInfo = { title: string; url: string }

export type TabRequest = {
  machineId: string
  machineLabel: string
  conversationId: number
  agentId: string
  title: string
  reason: string
  at: number
}

export type AgentRef = {
  machineId: string
  machineLabel: string
  conversationId: number
  agentId: string
  title: string
}

export type RequestKey = { machineId: string; conversationId: number }

export type RemoteTarget = RequestKey & { at: number }
export type RemoteTab = { id: string; title: string; origin: string }
export type RemoteRequest = {
  type: "remote-tabs"
  id: string
  action: "pair" | "list" | "share"
  token: string
  code?: string
  target?: RemoteTarget
  tabId?: string
}

export type ExtensionMessage =
  | { type: "remote-tabs-status"; enabled: boolean }
  | {
      type: "remote-tabs-result"
      id: string
      error?: string
      tabs?: RemoteTab[]
    }
  | { type: "hello"; token: string; name: string; version: string }
  | { type: "pair"; code: string; name: string; version: string }
  | {
      type: "share"
      shareId: string
      tab: TabInfo
      target: RequestKey | RemoteTarget | null
      remoteId?: string
    }
  | { type: "unshare"; shareId: string; reason: string }
  | { type: "tab"; shareId: string; tab: TabInfo }
  | { type: "cdp"; shareId: string; message: CdpMessage }
  | { type: "ping" }

export type HubMessage =
  | RemoteRequest
  | { type: "welcome"; extensionId: string; name: string }
  | { type: "paired"; extensionId: string; token: string }
  | { type: "refused"; reason: string }
  | { type: "requests"; requests: TabRequest[] }
  | { type: "bound"; shareId: string; agent: AgentRef }
  | { type: "ended"; shareId: string; reason: string }
  | { type: "cdp"; shareId: string; message: CdpCommand }
  | { type: "pong" }

export const CLOSE_UNPAIRED = 4401

export function hubSocketUrl(hubUrl: string) {
  const url = new URL(hubUrl)
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
  url.pathname = "/api/browser/extension"
  url.search = ""
  url.hash = ""
  return url.toString()
}

export function normalizeHubUrl(input: string) {
  const text = input.trim()
  if (!text) throw new Error("Enter the URL of your Smith hub")
  const withScheme = /^[a-z]+:\/\//i.test(text)
    ? text
    : /^(localhost|127\.|\[::1\])/.test(text)
      ? `http://${text}`
      : `https://${text}`
  const url = new URL(withScheme)
  if (url.protocol !== "https:" && url.protocol !== "http:")
    throw new Error("The hub URL must start with https:// or http://")
  return url.origin
}
