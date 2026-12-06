/** The options page: the hub URL, the pairing code, and the state. */
import type { ClientStatus } from "./hub-client.ts"
import { ask, onStatus } from "./messages.ts"
import { normalizeHubUrl } from "./protocol.ts"
import { hostOf, showState, stateText } from "./view.ts"

const form = document.getElementById("pair") as HTMLFormElement
const hubUrl = document.getElementById("hubUrl") as HTMLInputElement
const code = document.getElementById("code") as HTMLInputElement
const name = document.getElementById("name") as HTMLInputElement
const submit = document.getElementById("submit") as HTMLButtonElement
const message = document.getElementById("message")!
const paired = document.getElementById("paired")!

function render(status: ClientStatus) {
  showState(status)
  const known = Boolean(status.hubUrl) && status.state !== "unconfigured"
  paired.hidden = !known
  if (status.hubUrl && !hubUrl.value) hubUrl.value = status.hubUrl
  if (status.name && !name.value) name.value = status.name
  document.getElementById("pairedHub")!.textContent = hostOf(status.hubUrl)
  document.getElementById("pairedState")!.textContent = status.error
    ? `${stateText(status)}: ${status.error}`
    : stateText(status)
}

form.addEventListener("submit", (event) => {
  event.preventDefault()
  void (async () => {
    submit.disabled = true
    message.className = "muted"
    message.textContent = "Pairing…"
    try {
      const status = await ask({
        type: "pair",
        hubUrl: normalizeHubUrl(hubUrl.value),
        code: code.value,
        name: name.value.trim() || "Chrome",
      })
      code.value = ""
      message.textContent = "Paired. Open the Smith icon on a tab to share it."
      render(status)
    } catch (error) {
      message.className = "error"
      message.textContent =
        error instanceof Error ? error.message : String(error)
    } finally {
      submit.disabled = false
    }
  })()
})

document.getElementById("reconnect")?.addEventListener("click", () => {
  void ask({ type: "reconnect" }).then(render)
})
document.getElementById("forget")?.addEventListener("click", () => {
  void ask({ type: "forget" }).then(render)
})

onStatus(render)
void ask({ type: "status" }).then(render)
