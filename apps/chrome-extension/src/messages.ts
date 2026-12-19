/** Messages from the popup and the options page to the service worker. */
import type { ClientStatus } from "./hub-client.ts"
import type { RequestKey } from "./protocol.ts"

export type PageRequest =
  | { type: "status" }
  | { type: "remote-enabled"; enabled: boolean }
  | { type: "remote-code" }
  | {
      type: "share"
      tab: { id: number; title: string; url: string }
      target: RequestKey | null
    }
  | { type: "unshare"; tabId: number }
  | { type: "pair"; hubUrl: string; code: string; name: string }
  | { type: "forget" }
  | { type: "reconnect" }

export type PageReply =
  | { ok: true; status: ClientStatus; code?: string }
  | { ok: false; error: string }

/** The service worker tells open pages about a change. */
export type StatusChanged = { type: "status-changed"; status: ClientStatus }

export async function ask(request: PageRequest): Promise<ClientStatus> {
  return (await askPage(request)).status
}

export async function askPage(request: PageRequest) {
  const reply = (await chrome.runtime.sendMessage(request)) as PageReply
  if (!reply) throw new Error("The extension did not answer")
  if (!reply.ok) throw new Error(reply.error)
  return reply
}

export function onStatus(listener: (status: ClientStatus) => void) {
  chrome.runtime.onMessage.addListener((message: StatusChanged) => {
    if (message?.type === "status-changed") listener(message.status)
  })
}
