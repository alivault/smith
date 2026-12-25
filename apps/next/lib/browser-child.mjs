import { openBrowser, takeTab } from "./agent-browser.mjs"
// Private child_process IPC, no TCP listener. On loss of the worker close
// Chromium (also covers a killed worker halfway through browser startup).
let closing = false,
  session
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
  if (input.manual) {
    try {
      if (!session) throw new Error()
      await (await session).manual(input.manual)
      if (process.connected) process.send({ text: "Done" })
    } catch {
      if (process.connected)
        process.send({ error: true, text: "Could not confirm browser input." })
    }
    return
  }
  if (input.frame) {
    const image = await session
      ?.then((browser) => browser.frame(input.frame))
      .catch(() => undefined)
    if (process.connected) process.send({ frame: input.frame, image })
    return
  }
  if (input.tab) {
    try {
      session = takeTab(input.tab)
      const reply = await (await session).perform({ action: "snapshot" })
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
    session ??= openBrowser(process.env.SMITH_BROWSER_COOKIES)
    const reply = await (await session).perform(input.agent)
    if (process.connected) process.send(reply)
  } catch {
    if (process.connected)
      process.send({
        error: true,
        text: "Browser action not confirmed. Check Chrome availability, the URL and target. Inspect the page before retrying.",
      })
  }
})
