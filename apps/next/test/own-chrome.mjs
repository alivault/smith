// A tab of a person's own Chrome, and their cookies, in the hands of an agent:
// Settings, Smith's real extension and a real agent, in a disposable
// installation. The person's Chrome is a throwaway one with made-up sign-ins.
import assert from "node:assert/strict"
import { execFile, execFileSync } from "node:child_process"
import { once } from "node:events"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { chromium, webkit } from "playwright-core"
import { endTerminals } from "./terminals.mjs"

const at = (path) => fileURLToPath(new URL(path, import.meta.url))
const cli = process.env.SMITH_NEXT_TEST_CLI ?? at("../bin/smith.mjs")
const shots = process.env.SMITH_NEXT_SCREENSHOTS

// What the agent does after each tool result, in order.
let plan = []
const results = []
async function respond(req, res) {
  let body = ""
  for await (const chunk of req) body += chunk
  const { messages } = JSON.parse(body)
  const last = messages.at(-1)
  if (last.role === "tool") results.push(JSON.stringify(last.content))
  const step = plan.shift()
  const delta = step
    ? {
        role: "assistant",
        tool_calls: [
          {
            index: 0,
            id: `c${results.length}`,
            type: "function",
            function: { name: "browser", arguments: JSON.stringify(step) },
          },
        ],
      }
    : { role: "assistant", content: "All done." }
  res.writeHead(200, { "content-type": "text/event-stream" })
  for (const [part, finish_reason] of [
    [delta, null],
    [{}, step ? "tool_calls" : "stop"],
  ])
    res.write(
      `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", model: "smith-test", choices: [{ index: 0, delta: part, finish_reason }] })}\n\n`
    )
  res.end("data: [DONE]\n\n")
}
// A site that knows its visitor by a cookie.
function visit(req, res) {
  const known = /\bsid=(\w+)/.exec(req.headers.cookie ?? "")?.[1]
  res.writeHead(200, { "content-type": "text/html" })
  res.end(`<!doctype html><title>Accounts</title><h1>${known ? `Signed in as ${known}` : "Sign in first"}</h1>
<input aria-label="Note"><button onclick="document.querySelector('output').textContent='Saved '+document.querySelector('input').value">Save</button><output></output>`)
}
/** A Firefox profile with one cookie, in the made-up home folder. */
function firefox(home) {
  const base =
    process.platform === "darwin"
      ? join(home, "Library/Application Support/Firefox/Profiles")
      : join(home, ".mozilla/firefox")
  const profile = join(base, "abc.Example")
  mkdirSync(profile, { recursive: true })
  const db = new DatabaseSync(join(profile, "cookies.sqlite"))
  db.exec(
    "CREATE TABLE moz_cookies (host, name, value, path, expiry, isSecure, isHttpOnly, sameSite, originAttributes)"
  )
  const add = db.prepare(
    "INSERT INTO moz_cookies VALUES (?, 'sid', ?, '/', ?, 0, 1, 1, '')"
  )
  const later = Math.floor(Date.now() / 1000) + 86400
  add.run("127.0.0.1", "imported", later)
  add.run(".paypal.com", "money", later)
  add.run(".example.org", "other", later)
  db.close()
}

test(
  "an agent uses a shared tab, and cookies it was given",
  {
    timeout: 180000,
  },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), "smith-next-ui-"))
    const dir = join(root, "data")
    const project = join(root, "project")
    const home = join(root, "home")
    mkdirSync(project)
    if (shots) mkdirSync(shots, { recursive: true })
    firefox(home)
    const run = (...args) =>
      execFileSync(process.execPath, [cli, ...args, "--dir", dir], {
        encoding: "utf8",
        timeout: 60000,
        env: { ...process.env, SMITH_BROWSER_PROFILES_DIR: home },
      })
    // Not while this process waits: the model and the site are in it.
    const command = async (...args) =>
      (
        await promisify(execFile)(
          process.execPath,
          [cli, ...args, "--dir", dir],
          { timeout: 60000 }
        )
      ).stdout
    const model = createServer(respond).listen(0, "127.0.0.1")
    const site = createServer(visit).listen(0, "127.0.0.1")
    await Promise.all([once(model, "listening"), once(site, "listening")])
    const siteUrl = `http://127.0.0.1:${site.address().port}/`
    let browser, theirs, second
    try {
      run("start", "--port", "0")
      writeFileSync(
        join(dir, "models.json"),
        JSON.stringify({
          providers: {
            smoke: {
              baseUrl: `http://127.0.0.1:${model.address().port}/v1`,
              api: "openai-completions",
              apiKey: "smoke",
              models: [{ id: "smith-test" }],
            },
          },
        })
      )
      const link = run("restart", "--port", "0").match(/https?:\/\/\S+/)?.[0]
      browser = await chromium.launch(
        process.env.CHROMIUM_BIN ? {} : { channel: "chrome" }
      )
      const page = await browser.newPage({
        viewport: { width: 1280, height: 820 },
        reducedMotion: "reduce",
        colorScheme: process.env.SMITH_DARK ? "dark" : "light",
      })
      page.setDefaultTimeout(12000)
      const errors = []
      page.on("pageerror", (e) => errors.push(e.message))
      const role = (type, name) =>
        page.getByRole(type, { name, exact: true }).first()
      const capture = async (name, from = page) => {
        if (!shots) return
        await from.waitForTimeout(250)
        await from.screenshot({ path: join(shots, `${name}.png`) })
      }
      await page.goto(link)
      await role("button", "Settings").click()
      await page.locator('[data-smith-settings-nav="browser"]').click()
      const rows = page.locator("[data-smith-own-browser]")
      await rows.waitFor()
      await capture("browser-settings")

      // Pair the extension, as the dialog says.
      await role("button", "Connect…").click()
      const code = await page.locator("[data-smith-code]").innerText()
      const address = await page
        .getByRole("button", { name: /^http:\/\/localhost:\d+$/ })
        .innerText()
      const folder = await page
        .getByRole("listitem")
        .filter({ hasText: "Load unpacked" })
        .getByRole("button")
        .innerText()
      assert.ok(existsSync(join(folder, "manifest.json")), folder)
      await capture("browser-connect")
      theirs = await chromium.launchPersistentContext(join(root, "profile"), {
        channel: "chromium",
        headless: true,
        args: [
          `--disable-extensions-except=${folder}`,
          `--load-extension=${folder}`,
        ],
      })
      const worker =
        theirs.serviceWorkers()[0] ??
        (await theirs.waitForEvent("serviceworker"))
      const extension = `chrome-extension://${new URL(worker.url()).host}`
      const options = await theirs.newPage()
      await options.goto(`${extension}/options.html`)
      await options.fill("#hubUrl", address)
      await options.fill("#code", code)
      await options.fill("#name", "Example Chrome")
      await options.click("#submit")
      await page.getByText("Example Chrome is connected.").waitFor()
      await role("button", "Done").click()
      await rows.getByText("Connected", { exact: true }).waitFor()

      // Their tab, with their own sign-in.
      await theirs.addCookies([{ name: "sid", value: "owner", url: siteUrl }])
      const tab = await theirs.newPage()
      await tab.goto(siteUrl)
      const tabId = await options.evaluate(
        async (url) => (await chrome.tabs.query({ url }))[0].id,
        siteUrl
      )
      plan = [
        { action: "use_my_tab", text: "Write the note" },
        { action: "fill", selector: "input", value: "from an agent" },
        { action: "click", text: "Save" },
        { action: "close" },
      ]
      const agent = (
        await command(
          "agent",
          "start",
          project,
          "Write a note on my account page",
          "--model",
          "smoke/smith-test"
        )
      ).trim()
      const popup = await theirs.newPage()
      await popup.setViewportSize({ width: 340, height: 360 })
      await popup.goto(`${extension}/popup.html?tab=${tabId}`)
      await popup.locator("button.request").waitFor()
      await rows.getByText(/asks for a tab/).waitFor()
      await capture("browser-asking")
      await capture("browser-popup", popup)
      // The conversation says what to do.
      await role("button", "Close").click()
      await page.getByText("Write a note on my account page").first().click()
      await page
        .getByText(/Asks for a tab of your Chrome\. Open that tab/)
        .waitFor()
      await capture("browser-waiting")
      await popup.click("button.request")
      await tab.waitForFunction(
        () =>
          document.querySelector("output").textContent ===
          "Saved from an agent",
        undefined,
        { timeout: 30000 }
      )
      assert.equal(
        JSON.parse(await command("agent", "wait", agent, "--json")).answer,
        "All done."
      )
      assert.match(results[0], /shared this tab: Accounts/)
      assert.match(results[0], /Signed in as owner/)
      assert.match(results[2], /Saved from an agent/)
      // Given back: nothing is shared any more, and the tab is still there.
      await popup.getByText("Share this tab with Smith").waitFor()
      assert.ok(!tab.isClosed())

      // A separate owner sign-in on a phone, not the extension browser.
      await options.click("#toggleRemote")
      await options.click("#generateCode")
      await options.waitForFunction(() =>
        /^\d{8}$/.test(document.querySelector("#remoteCode").textContent)
      )
      const remoteCode = await options.locator("#remoteCode").innerText()
      plan = [
        { action: "use_my_tab", text: "Check the saved note" },
        { action: "close" },
      ]
      results.length = 0
      await command("agent", "send", agent, "Check the note in my tab")
      second =
        process.env.SMITH_TEST_ENGINE === "webkit"
          ? await webkit.launch()
          : browser
      const phone = await second.newPage({
        viewport: { width: 390, height: 820 },
        hasTouch: true,
        isMobile: true,
        reducedMotion: "reduce",
      })
      phone.setDefaultTimeout(12000)
      phone.on("pageerror", (e) => errors.push(e.message))
      const tap = (name) =>
        phone.getByRole("button", { name, exact: true }).first().tap()
      await phone.goto(run("login").match(/https?:\/\/\S+/)[0])
      await phone.locator("[data-coding-rail-open]:visible").first().tap()
      await tap("Settings")
      await phone.locator('[data-smith-settings-nav="browser"]').tap()
      await tap("Share a tab")
      await tap("Example Chrome")
      await phone.getByLabel("Remote pairing code").fill(remoteCode)
      await tap("Pair device")
      await phone.getByRole("searchbox", { name: "Search tabs" }).waitFor()
      await capture("remote-tabs", phone)
      await phone.getByRole("button", { name: /Accounts/ }).tap()
      await phone.getByRole("button", { name: "Share this tab" }).waitFor()
      await capture("remote-share", phone)
      await tap("Share this tab")
      await tab.waitForFunction(() => document.title === "Accounts")
      await phone
        .getByRole("button", { name: "Share this tab" })
        .waitFor({ state: "hidden" })
      await command("agent", "wait", agent)
      assert.match(results[0], /Saved from an agent/)
      assert.ok(!tab.isClosed())
      await phone.close()
      // The same request flow from the other computer’s desktop browser.
      // Its sign-in must pair separately, even with the same Chrome.
      plan = [
        { action: "use_my_tab", text: "Read the account heading" },
        { action: "close" },
      ]
      results.length = 0
      await command("agent", "send", agent, "Read the heading")
      await role("button", "Settings").click()
      await page.locator('[data-smith-settings-nav="browser"]').click()
      await role("button", "Share a tab").click()
      await role("button", "Example Chrome").click()
      const pair = page.getByLabel("Remote pairing code")
      await pair.waitFor()
      await options.click("#generateCode")
      await options.waitForFunction((old) => {
        const code = document.querySelector("#remoteCode").textContent
        return code.length === 8 && code !== old
      }, remoteCode)
      await pair.fill(await options.locator("#remoteCode").innerText())
      await role("button", "Pair device").click()
      await page.getByRole("button", { name: /Accounts/ }).waitFor()
      await capture("remote-desktop")
      await page.getByRole("button", { name: /Accounts/ }).click()
      await role("button", "Share this tab").click()
      await role("button", "Share this tab").waitFor({ state: "hidden" })
      await command("agent", "wait", agent)
      assert.match(results[0], /Signed in as owner/)
      await role("button", "Close").click()
      // Cookies: only of the site that was chosen.
      await role("button", "Settings").click()
      await page.locator('[data-smith-settings-nav="browser"]').click()
      await role("button", "Choose sites…").click()
      await page.getByRole("button", { name: /^Firefox/ }).click()
      await page.getByRole("checkbox", { name: "127.0.0.1" }).click()
      await page.getByText("Bank or payments").waitFor()
      await capture("browser-cookies")
      await role("button", "Give agents 1 site").click()
      await rows.getByText(/From Firefox, abc\.Example/).waitFor()
      await capture("browser-given")
      const kept = join(dir, "smith-browser-cookies.json")
      assert.equal(statSync(kept).mode & 0o777, 0o600)
      assert.ok(!/money|other/.test(readFileSync(kept, "utf8")))
      const open = async () => {
        plan = [{ action: "open", url: siteUrl }, { action: "close" }]
        results.length = 0
        await command("agent", "send", agent, "Look at my account page")
        await command("agent", "wait", agent)
        return results[0]
      }
      assert.match(await open(), /Signed in as imported/)
      await rows.getByRole("button", { name: "Remove" }).last().click()
      await rows.getByText("Import cookies").waitFor()
      assert.ok(!existsSync(kept))
      assert.match(await open(), /Sign in first/)

      // Removed: it can't come back, and an agent is told so at once.
      await rows.getByRole("button", { name: "Remove" }).first().click()
      await rows.getByText("Example Chrome").waitFor({ state: "hidden" })
      plan = [{ action: "use_my_tab", text: "Again" }]
      results.length = 0
      await command("agent", "send", agent, "Use my tab")
      await command("agent", "wait", agent)
      assert.match(results[0], /No Chrome is connected/)
      assert.deepEqual(errors, [])
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 740 })
        await capture(`browser-settings-${width}`)
      }
    } finally {
      if (process.exitCode || results.length) t.diagnostic(results.join("\n"))
      for (const each of [model, site]) {
        each.close()
        each.closeAllConnections()
      }
      await theirs?.close()
      if (second !== browser) await second?.close()
      await browser?.close()
      try {
        run("stop")
      } finally {
        endTerminals(root)
        rmSync(root, { recursive: true, force: true })
      }
    }
  }
)
