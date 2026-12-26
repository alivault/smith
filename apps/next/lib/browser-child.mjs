import { openBrowser, takeTab } from "./agent-browser.mjs"
// Private child_process IPC, no TCP listener. On loss of the worker close
// Chromium (also covers a killed worker halfway through browser startup).
let closing = false,
  session,
  watching = false
/** What the Browser pane shows. */
function post(live) {
  if (process.connected && !closing) process.send({ live })
}
function begin(made) {
  session = made
  void made.then((browser) => browser.live(post, watching)).catch(() => {})
  return made
}
const open = () =>
  session ?? begin(openBrowser(process.env.SMITH_BROWSER_COOKIES))
async function close() {
  if (closing) return
  closing = true
  try {
    await (await session)?.close()
  } finally {
    process.exit(0)
  }
}
process.on("disconnect", close)
process.on("message", async (input) => {
  if (closing) return
  if (input.watch !== undefined) {
    watching = input.watch
    void session
      ?.then((browser) => browser.live(post, watching))
      .catch(() => {})
    return
  }
  if (input.act) {
    try {
      // Only an address opens a browser.
      if (!session && !input.act.some(({ type }) => type === "navigate")) return
      ;(await open()).act(input.act)
    } catch {
      post({
        failed:
          "Chrome did not start. Is Google Chrome installed on this device?",
      })
      await close()
    }
    return
  }
  if (input.copy) {
    const text = await session
      ?.then((browser) => browser.copy(input.cut))
      .catch(() => "")
    if (process.connected) process.send({ copied: input.copy, text })
    return
  }
  if (input.tab) {
    try {
      const reply = await (
        await begin(takeTab(input.tab))
      ).perform({ action: "snapshot" })
      if (process.connected) process.send(reply)
    } catch {
      if (process.connected)
        process.send({
          error: true,
          text: "Could not take the shared tab. Ask for it again if it is still needed.",
        })
    }
    return
  }
  try {
    const reply = await (await open()).perform(input.agent)
    if (process.connected) process.send(reply)
  } catch {
    if (process.connected)
      process.send({
        error: true,
        text: "Browser action not confirmed. Check Chrome availability, the URL and target. Inspect the page before retrying.",
      })
  }
})
