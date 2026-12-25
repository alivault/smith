// A phone whose browser never answers a "go back" (Safari does this now and
// then). Nothing else may wait for it: tabs, the sidebar and Back go on.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { chromium, devices, webkit } from "playwright-core"
import { endTerminals } from "./terminals.mjs"

const cli =
  process.env.SMITH_NEXT_TEST_CLI ??
  fileURLToPath(new URL("../bin/smith.mjs", import.meta.url))
const engine = process.env.SMITH_TEST_ENGINE === "webkit" ? webkit : chromium
const shots = process.env.SMITH_NEXT_SCREENSHOTS

test("a phone, by touch", { timeout: 120000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "smith-next-ui-"))
  const dir = join(root, "data")
  const project = join(root, "gallery")
  mkdirSync(project)
  if (shots) mkdirSync(shots, { recursive: true })
  const run = (...args) =>
    execFileSync(process.execPath, [cli, ...args, "--dir", dir], {
      encoding: "utf8",
      timeout: 45000,
    })
  let browser
  try {
    run("start", "--port", "0")
    const local = {
      baseUrl: "http://127.0.0.1:9/v1",
      api: "openai-completions",
    }
    writeFileSync(
      join(dir, "models.json"),
      JSON.stringify({
        providers: {
          local: { ...local, apiKey: "x", models: [{ id: "none" }] },
        },
      })
    )
    run("restart", "--port", "0")
    run("agent", "start", project, "Hello", "--model", "local/none")
    browser = await engine.launch(
      engine === chromium && !process.env.CHROMIUM_BIN
        ? { channel: "chrome" }
        : {}
    )
    for (const mode of ["answers", "never goes", "goes and never says so"])
      await t.test(mode, async () => {
        const context = await browser.newContext({ ...devices["iPhone 15"] })
        const page = await context.newPage()
        page.setDefaultTimeout(8000)
        const tabs = (want) =>
          page.waitForFunction(
            (want) =>
              [...document.querySelectorAll('[role="tab"]')].some(
                (tab) =>
                  tab.ariaSelected === "true" &&
                  tab.getClientRects().length > 0 &&
                  tab.textContent.trim() === want
              ),
            want
          )
        const tab = (name) => page.getByRole("tab", { name, exact: true })
        const button = (name) => page.getByRole("button", { name, exact: true })
        const drawer = page.locator("[data-coding-drawer]")
        await page.goto(run("login").match(/https?:\/\/\S+/)[0])
        const opener = page.locator("[data-coding-rail-open]:visible").first()
        await opener.tap()
        await drawer.waitFor()
        await page.waitForTimeout(500)
        if (shots)
          await page.screenshot({ path: join(shots, "phone-rail.png") })
        // Name, then search, then Inbox, then the projects.
        const rows = await drawer.evaluate((node) =>
          [
            "[data-smith-home]",
            '[aria-label="Search agents"]',
            "[data-coding-inbox-entry]",
            '[data-coding-section="pi.coding.places"]',
          ].map((each) => node.querySelector(each).getBoundingClientRect().top)
        )
        assert.deepEqual(
          rows,
          rows.toSorted((a, b) => a - b)
        )
        assert.equal(new Set(rows).size, rows.length)
        const edge = await drawer.evaluate((node) => {
          const close = node.querySelector('[aria-label="Close sidebar"]')
          return (
            node.getBoundingClientRect().right -
            close.getBoundingClientRect().right
          )
        })
        assert.ok(edge >= 0 && edge < 20, `Close is ${edge} from the edge`)
        await page.getByText("Hello", { exact: true }).first().tap()
        await tabs("Conversation")
        await button("Add a view").first().tap()
        const sheet = page.getByRole("dialog")
        await sheet.getByText("Files", { exact: true }).last().waitFor()
        await page.waitForTimeout(400)
        await page.evaluate((mode) => {
          if (mode === "answers") return
          const real = navigation.traverseTo.bind(navigation)
          const never = new Promise(() => {})
          navigation.traverseTo = (...args) => {
            if (mode !== "never goes") real(...args).finished.catch(() => {})
            return { committed: never, finished: never }
          }
        }, mode)
        await sheet.getByText("Files", { exact: true }).last().tap()
        await tabs("Files")
        await tab("Conversation").tap()
        await tabs("Conversation")
        await tab("Files").tap()
        await tabs("Files")
        await page.waitForTimeout(600)
        await opener.tap()
        await drawer.waitFor()
        await page.waitForTimeout(1800)
        assert.equal(await drawer.count(), 1, "The sidebar closed by itself")
        await button("Close sidebar").tap()
        await drawer.waitFor({ state: "hidden" })
        await page.waitForTimeout(600)
        await tab("Conversation").tap()
        await tabs("Conversation")
        await page.goBack()
        await tabs("Files")
        await context.close()
      })
  } finally {
    await browser?.close()
    try {
      run("stop")
    } finally {
      endTerminals(root)
      rmSync(root, { recursive: true, force: true })
    }
  }
})
