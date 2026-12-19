/** The options page: the hub URL, the pairing code, and the state. */
import type { ClientStatus } from "./hub-client.ts"
import { ask, askPage, onStatus } from "./messages.ts"
import { normalizeHubUrl } from "./protocol.ts"
import { hostOf, showState, stateText } from "./view.ts"

const form = document.getElementById("pair") as HTMLFormElement
const hubUrl = document.getElementById("hubUrl") as HTMLInputElement
const code = document.getElementById("code") as HTMLInputElement
const name = document.getElementById("name") as HTMLInputElement
const submit = document.getElementById("submit") as HTMLButtonElement
const message = document.getElementById("message")!
const paired = document.getElementById("paired")!

const toggle = document.getElementById("toggleRemote") as HTMLButtonElement
const generate = document.getElementById("generateCode") as HTMLButtonElement
const remoteError = document.getElementById("remoteError")!
const remoteCode = document.getElementById("remoteCode")!
const help = document.getElementById("codeHelp")!
let expires: number | undefined
let clear: number | undefined
let enabled = false

function clearCode() {
  window.clearTimeout(clear)
  remoteCode.textContent = ""
  help.hidden = true
  expires = undefined
}

async function changeRemote(makeCode: boolean) {
  remoteError.textContent = ""
  clearCode()
  try {
    const reply = await askPage(
      makeCode
        ? { type: "remote-code" }
        : { type: "remote-enabled", enabled: !enabled }
    )
    if (reply.code && reply.status.codeExpires) {
      expires = reply.status.codeExpires
      remoteCode.textContent = reply.code
      clear = window.setTimeout(clearCode, Math.max(0, expires - Date.now()))
      help.hidden = false
    }
    render(reply.status)
  } catch (error) {
    remoteError.textContent =
      error instanceof Error ? error.message : String(error)
  }
}
toggle.onclick = () => void changeRemote(false)
generate.onclick = () => void changeRemote(true)

function render(status: ClientStatus) {
  showState(status)
  const known = Boolean(status.hubUrl) && status.state !== "unconfigured"
  paired.hidden = !known
  enabled = status.remoteEnabled
  document.getElementById("remote")!.hidden =
    !known || status.state === "unpaired"
  toggle.textContent = enabled ? "Turn off and revoke all" : "Turn on"
  toggle.disabled = !enabled && status.state !== "connected"
  generate.hidden = !enabled
  generate.disabled = status.state !== "connected"
  document.getElementById("remoteState")!.textContent = enabled
    ? `On · ${status.remoteCount} paired ${status.remoteCount === 1 ? "device" : "devices"}. Turning off ends remote shares and forgets all devices.`
    : "Off. You can still share from the toolbar."
  if (!enabled || expires !== status.codeExpires) clearCode()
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
