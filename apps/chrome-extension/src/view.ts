/** Helpers for the popup and the options page. */
import type { ClientStatus } from "./hub-client.ts"

export function stateText(status: ClientStatus) {
  switch (status.state) {
    case "connected":
      return "Connected"
    case "connecting":
      return "Connecting…"
    case "offline":
      return "Offline"
    case "unpaired":
      return "Not paired"
    case "unconfigured":
      return "Not set up"
  }
}

export function showState(status: ClientStatus) {
  const dot = document.getElementById("dot")
  const state = document.getElementById("state")
  if (dot) dot.className = `dot ${status.state}`
  if (state) state.textContent = stateText(status)
}

/** Make an element with a class and text. */
export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: { className?: string; text?: string } = {},
  ...children: Array<Node | string>
) {
  const node = document.createElement(tag)
  if (options.className) node.className = options.className
  if (options.text !== undefined) node.textContent = options.text
  node.append(...children)
  return node
}

export function hostOf(url: string | undefined) {
  if (!url) return ""
  try {
    return new URL(url).host
  } catch {
    return url
  }
}
