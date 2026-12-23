import type { MouseEvent } from "react"
import { isRemoteMachine } from "@/lib/smith/machine"
import { toast } from "@/lib/smith/toast"
import { isLoopbackHost } from "./agent/preview-origin"

// Preview forwards HTTP, not TLS. Don't treat Smith itself as a dev server.
const smithPorts = new Set([3141, 3142, 3149, 3150])

export function conversationDevAddress(href: string) {
  if (!/^http:\/\//i.test(href)) return
  const url = URL.parse(href)
  if (!url || !isLoopbackHost(url.hostname) || url.username || url.password)
    return
  const port = Number(url.port)
  if (port < 1024 || smithPorts.has(port)) return
  return { port, path: `${url.pathname}${url.search}${url.hash}` }
}

/** Only a click in the transcript can start a forward, never rendering a message. */
export async function openConversationDevLink(
  event: MouseEvent,
  machineId: string
) {
  if (
    !event.isTrusted ||
    event.defaultPrevented ||
    event.altKey ||
    (event.button !== 0 && event.button !== 1)
  )
    return
  if (!isRemoteMachine(machineId) && isLoopbackHost(window.location.hostname))
    return
  const link =
    event.target instanceof Element ? event.target.closest("a[href]") : null
  if (
    !link ||
    !event.currentTarget.contains(link) ||
    link.hasAttribute("download")
  )
    return
  const address = conversationDevAddress(link.getAttribute("href") ?? "")
  if (!address) return
  event.preventDefault()
  // Safari needs the tab opened before the first await. Keep Preview lazy.
  const tab = window.open("", "_blank")
  if (!tab) {
    toast.error("Allow pop-ups for Smith to open the dev server.")
    return
  }
  try {
    const { devServerTabUrl, navigateTab } =
      await import("./agent/browser-preview")
    const url = await devServerTabUrl(machineId, address)
    if (!tab.closed) navigateTab(tab, url)
  } catch (error) {
    tab.close()
    toast.error(
      error instanceof Error ? error.message : "Could not open the dev server"
    )
  }
}
