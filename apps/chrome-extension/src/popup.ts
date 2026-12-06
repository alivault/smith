/**
 * The popup of the toolbar icon: share this tab with an agent that asked,
 * or with any agent that asks next; stop sharing; who controls the tab.
 */
import type { ClientStatus } from "./hub-client.ts"
import { ask, onStatus } from "./messages.ts"
import { isDebuggableUrl } from "./tab-session.ts"
import { element, hostOf, showState } from "./view.ts"

const main = document.getElementById("main")!
let tab: chrome.tabs.Tab | undefined
let error = ""

async function run(work: () => Promise<ClientStatus>) {
  try {
    error = ""
    render(await work())
  } catch (problem) {
    error = problem instanceof Error ? problem.message : String(problem)
    render(await ask({ type: "status" }))
  }
}

function render(status: ClientStatus) {
  showState(status)
  const hub = document.getElementById("hub")
  if (hub) hub.textContent = hostOf(status.hubUrl)
  main.replaceChildren(...content(status))
}

function content(status: ClientStatus): Node[] {
  const nodes: Node[] = []
  if (error) nodes.push(element("p", { className: "error", text: error }))
  if (status.state === "unconfigured" || status.state === "unpaired") {
    nodes.push(
      element("p", {
        text:
          status.state === "unpaired"
            ? "The hub does not know this extension any more. Pair it again in Options."
            : "Pair this extension with your Smith hub first.",
      }),
      button("Open Options", "primary", () => chrome.runtime.openOptionsPage())
    )
    return nodes
  }
  if (status.state !== "connected") {
    nodes.push(
      element("p", {
        className: "muted",
        text: status.error
          ? `Smith is not reachable: ${status.error}`
          : "Connecting to Smith…",
      })
    )
    return nodes
  }
  const id = tab?.id
  const share = status.shares.find((entry) => entry.tabId === id)
  if (share && id !== undefined) {
    const card = element("div", { className: "card" })
    if (share.agent)
      card.append(
        element(
          "p",
          {},
          "Controlled by ",
          element("strong", { text: share.agent.title })
        ),
        element("p", {
          className: "muted",
          text: `on ${share.agent.machineLabel}`,
        })
      )
    else
      card.append(
        element("p", {
          text: share.waitingFor
            ? "Waiting for the agent…"
            : "Waiting for an agent that asks…",
        })
      )
    card.append(
      button("Stop sharing", "primary", () =>
        run(() => ask({ type: "unshare", tabId: id }))
      )
    )
    nodes.push(card)
    return nodes
  }
  if (!tab || id === undefined || !isDebuggableUrl(tab.url)) {
    nodes.push(
      element("p", {
        className: "muted",
        text: "Chrome does not let extensions control this page.",
      })
    )
    return nodes
  }
  const info = { id, title: tab.title ?? "", url: tab.url ?? "" }
  nodes.push(element("h2", { text: "Share this tab with Smith" }))
  const list = element("div", { className: "list" })
  for (const request of status.requests) {
    const item = element(
      "button",
      { className: "request" },
      element("strong", { text: request.title }),
      element("span", { text: request.reason }),
      element("span", { text: request.machineLabel })
    )
    item.addEventListener("click", () =>
      run(() =>
        ask({
          type: "share",
          tab: info,
          target: {
            machineId: request.machineId,
            conversationId: request.conversationId,
          },
        })
      )
    )
    list.append(item)
  }
  if (status.requests.length === 0)
    list.append(
      element("p", { className: "muted", text: "No agent asks for a tab now." })
    )
  list.append(
    button("Any agent that asks", "", () =>
      run(() => ask({ type: "share", tab: info, target: null }))
    )
  )
  nodes.push(list)
  if (status.notice)
    nodes.push(
      element("p", { className: "muted", text: `Last share: ${status.notice}` })
    )
  return nodes
}

function button(text: string, className: string, onClick: () => unknown) {
  const node = element("button", { className, text })
  node.addEventListener("click", () => void onClick())
  return node
}

document.getElementById("options")?.addEventListener("click", (event) => {
  event.preventDefault()
  void chrome.runtime.openOptionsPage()
})

onStatus(render)
void (async () => {
  // `?tab=<id>`: the popup for another tab, when it opens as a page (tests).
  const wanted = Number(new URLSearchParams(location.search).get("tab"))
  tab = wanted
    ? await chrome.tabs.get(wanted).catch(() => undefined)
    : (await chrome.tabs.query({ active: true, currentWindow: true }))[0]
  await run(() => ask({ type: "status" }))
})()
