/**
 * A real check of the unpacked extension: `pnpm --filter
 * @smith/chrome-extension e2e`. Not part of `pnpm check`: it opens a Chrome
 * window.
 *
 * It starts a small hub (the server's extension relay and user tabs, on a
 * random port), opens Chrome for Testing (Playwright's Chromium; branded
 * Chrome no longer loads unpacked extensions from the command line) with a
 * temp profile and `dist/` loaded, pairs on the options page, shares a tab
 * from the popup with an agent that asks, drives it with Playwright over
 * the relay, and stops it from the popup. Screenshots of the popup and the
 * options page, light and dark, go to `$SMITH_E2E_OUT` (default: a temp
 * folder).
 *
 * Never the user's Chrome profile, never Smith's ports, never ~/.smith.
 */
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { mkdirSync, mkdtempSync } from "node:fs"
import { createServer } from "node:http"
import { createRequire } from "node:module"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

import { Router } from "../../smith/server/src/http.ts"
import { Security } from "../../smith/server/src/security.ts"
import { remoteTabsHandler } from "../../smith/server/src/services/remote-tabs.ts"
import {
  BrowserExtensionHub,
  EXTENSION_PATH,
} from "../../smith/server/src/services/browser-extension.ts"
import { UserTabs } from "../../smith/server/src/services/user-tab.ts"

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const server = join(root, "..", "smith", "server")
const require = createRequire(join(server, "package.json"))
const playwright = (await import(
  pathToFileURL(require.resolve("playwright-core")).href
)) as typeof import("playwright-core") & {
  default?: typeof import("playwright-core")
}
const chromium = playwright.chromium ?? playwright.default!.chromium

const out =
  process.env.SMITH_E2E_OUT ?? mkdtempSync(join(tmpdir(), "smith-ext-e2e-"))
mkdirSync(out, { recursive: true })

execFileSync("node", [join(root, "build.mjs")], { stdio: "inherit" })
const dist = join(root, "dist")

const step = (text: string) => console.log(`• ${text}`)

// A page of "the user's" site.
const site = createServer((_request, response) => {
  response.writeHead(200, { "content-type": "text/html" })
  response.end(`<!doctype html><title>My bank</title><h1>Balance</h1>
<input id="note" placeholder="Note"><button onclick="document.querySelector('#out').textContent='saved '+document.querySelector('#note').value">Save</button><p id="out">idle</p>`)
})
await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve))
const siteUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`

// The hub: the extension socket, as in server.ts.
const dataDir = mkdtempSync(join(tmpdir(), "smith-ext-e2e-hub-"))
const userTabs = new UserTabs()
const hub = new BrowserExtensionHub({
  dataDir,
  local: userTabs,
  localLabel: () => "e2e hub",
})
const security = new Security("127.0.0.1")
const remotePath = "/api/browser/extensions/remote"
const router = new Router().post(remotePath, remoteTabsHandler(hub))
const http = createServer(async (request, response) => {
  if (await router.handle(request, response)) return
  response.writeHead(404)
  response.end()
})
http.on("upgrade", (request, socket, head) => {
  socket.on("error", () => socket.destroy())
  try {
    security.checkExtension(request)
  } catch {
    socket.destroy()
    return
  }
  if (new URL(request.url ?? "/", "http://x").pathname === EXTENSION_PATH)
    hub.upgrade(request, socket, head)
  else socket.destroy()
})
await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve))
const hubUrl = `http://localhost:${(http.address() as AddressInfo).port}`

const profile = mkdtempSync(join(tmpdir(), "smith-ext-e2e-profile-"))
const context = await chromium.launchPersistentContext(profile, {
  headless: false,
  args: [
    `--disable-extensions-except=${dist}`,
    `--load-extension=${dist}`,
    "--no-first-run",
    "--no-default-browser-check",
  ],
  viewport: { width: 1100, height: 760 },
})
try {
  const worker =
    context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"))
  const extensionId = new URL(worker.url()).host
  step(`extension ${extensionId} loaded`)

  // Pair on the options page.
  const { code } = hub.pairings.createCode()
  const options = await context.newPage()
  await options.goto(`chrome-extension://${extensionId}/options.html`)
  await options.fill("#hubUrl", hubUrl)
  await options.fill("#code", code)
  await options.fill("#name", "E2E Chrome")
  await options.click("#submit")
  await options.waitForSelector("text=Paired.", { timeout: 15_000 })
  await options.waitForSelector("#state:text('Connected')")
  assert.equal(hub.status().extensions[0]?.name, "E2E Chrome")
  assert.equal(hub.status().extensions[0]?.connected, true)
  step("paired on the options page")
  for (const scheme of ["light", "dark"] as const) {
    await options.emulateMedia({ colorScheme: scheme })
    await options.screenshot({ path: join(out, `options-${scheme}.png`) })
  }

  // The user's tab.
  const page = await context.newPage()
  await page.goto(siteUrl)
  const tabId = (await options.evaluate(
    async (url) => (await chrome.tabs.query({ url }))[0]?.id,
    siteUrl
  )) as number
  assert.ok(tabId)

  // An agent asks.
  let attached = false
  const cancel = userTabs.ask(
    {
      conversationId: 1,
      agentId: "s1",
      title: "Budget agent",
      reason: "Read my balance",
    },
    () => {
      attached = true
    }
  )
  const popup = await context.newPage()
  await popup.setViewportSize({ width: 340, height: 360 })
  await popup.goto(`chrome-extension://${extensionId}/popup.html?tab=${tabId}`)
  await popup.waitForSelector("text=Budget agent")
  for (const scheme of ["light", "dark"] as const) {
    await popup.emulateMedia({ colorScheme: scheme })
    await popup.screenshot({ path: join(out, `popup-request-${scheme}.png`) })
  }
  await popup.click("button.request")
  await popup.waitForSelector("text=Controlled by")
  for (const scheme of ["light", "dark"] as const) {
    await popup.emulateMedia({ colorScheme: scheme })
    await popup.screenshot({ path: join(out, `popup-shared-${scheme}.png`) })
  }
  assert.ok(attached)
  cancel()
  step("shared the tab from the popup")
  const badge = await options.evaluate(
    (id) => chrome.action.getBadgeText({ tabId: id }),
    tabId
  )
  assert.equal(badge, "ON")

  // The agent drives the real tab through the hub and chrome.debugger.
  const driver = await userTabs.driver(1)
  const { page: driven } = await driver.page()
  const snapshot = await driver.snapshot(driven)
  assert.match(snapshot.elements.join("\n"), /button "Save"/)
  await driven.fill("#note", "from Smith")
  await driven.click("button")
  assert.equal(await page.textContent("#out"), "saved from Smith")
  assert.equal(await driven.evaluate("document.title"), "My bank")
  const shot = await driven.screenshot()
  assert.ok(shot.length > 1000)
  step("snapshot, fill, click, eval, and screenshot on the real tab")

  // A tab that the agent opens is a child of the shared tab.
  const opened = await driver.open(1, [], `${siteUrl}?two`, true)
  assert.equal(await opened.page.title(), "My bank")
  const tabs = await driver.tabs()
  assert.equal(tabs.tabs.length, 2)
  await driver.closeTab(1, opened.id)
  step("a child tab opened and closed")

  // Stop sharing in the popup.
  await popup.click("text=Stop sharing")
  await popup.waitForSelector("text=Share this tab with Smith")
  for (let i = 0; i < 50 && userTabs.attachment(1); i++)
    await new Promise((resolve) => setTimeout(resolve, 100))
  assert.equal(userTabs.attachment(1), undefined)
  assert.equal(userTabs.endReason(1), "The user stopped sharing the tab")
  assert.equal(
    await options.evaluate(
      (id) => chrome.action.getBadgeText({ tabId: id }),
      tabId
    ),
    ""
  )
  step("stopped from the popup; the agent learns why")
  // A second client pairs once and grants exactly one pending request.
  const device = {
    extensionId: hub.status().extensions[0]!.id,
    token: randomBytes(32).toString("hex"),
  }
  const post = (fields: Record<string, unknown>) =>
    fetch(hubUrl + remotePath, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...device, ...fields }),
    })
  const target = { machineId: "local", agentId: "s2" }
  const stop = userTabs.ask(
    {
      conversationId: 2,
      agentId: target.agentId,
      title: "Second agent",
      reason: "Inspect the page",
    },
    () => {}
  )
  const list = { action: "list", ...target }
  assert.equal((await post(list)).ok, false)
  await options.click("#toggleRemote")
  await options.click("#generateCode")
  await options.waitForSelector("#remoteCode:visible")
  const digits = await options.locator("#remoteCode").innerText()
  const pair = { action: "pair", code: digits }
  assert.ok((await post(pair)).ok, "device must pair")
  assert.equal(
    (await post({ ...pair, token: randomBytes(32).toString("hex") })).ok,
    false
  )
  const select = async () => {
    const response = await post(list)
    assert.ok(response.ok, "paired client can list tabs")
    const result = (await response.json()) as {
      request: { at: number }
      tabs: { id: string; origin: string; title: string }[]
    }
    assert.ok(!JSON.stringify(result.tabs).includes("private-query"))
    const tab = result.tabs.find((t) => t.origin === new URL(siteUrl).origin)
    assert.ok(tab)
    return { action: "share", ...target, tabId: tab.id, at: result.request.at }
  }
  const stale = await select()
  await page.goto(siteUrl + "?private-query")
  assert.equal((await post(stale)).ok, false)
  assert.equal(userTabs.attachment(2), undefined)
  const grant = await select()
  assert.ok((await post(grant)).ok, "fresh explicit grant must succeed")
  stop()
  const remoteDriver = await userTabs.driver(2)
  const remotePage = (await remoteDriver.page()).page
  assert.equal(remotePage.url(), page.url())
  const remoteSnapshot = await remoteDriver.snapshot(remotePage)
  assert.equal(remoteSnapshot.title, "My bank")
  assert.match(remoteSnapshot.elements.join("\n"), /button "Save"/)
  const detached = new Promise<void>((resolve) => {
    const unsubscribe = userTabs.watch(2, () => {
      if (userTabs.attachment(2)) return
      unsubscribe()
      resolve()
    })
  })
  await options.click("#toggleRemote")
  await detached
  assert.equal(userTabs.attachment(2), undefined)
  await options.click("#toggleRemote")
  await options.waitForSelector("#generateCode")
  const cancelAgain = userTabs.ask(
    {
      conversationId: 2,
      agentId: target.agentId,
      title: "Second agent",
      reason: "Ask again",
    },
    () => {}
  )
  assert.equal((await post(list)).ok, false)
  cancelAgain()
  step(
    "remote opt-in, one-time pairing, stale tab rejection, control and revocation"
  )
  console.log(`Screenshots: ${out}`)
  console.log("E2E passed")
} finally {
  await context.close()
  hub.close()
  await userTabs.close()
  http.close()
  site.close()
}
