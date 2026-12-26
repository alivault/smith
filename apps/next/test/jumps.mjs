// The jumps beside a conversation, in a long one that comes a page at a time.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { chromium, devices, webkit } from "playwright-core"
import { answer, said, smithData } from "./smith-fixture.mjs"
import { endTerminals } from "./terminals.mjs"

const cli =
  process.env.SMITH_NEXT_TEST_CLI ??
  fileURLToPath(new URL("../bin/smith.mjs", import.meta.url))
const shots = process.env.SMITH_NEXT_SCREENSHOTS
const names = {
  first: "Jump to first message",
  previous: "Jump to your previous message",
  next: "Jump to your next message",
  latest: "Jump to latest message",
}

test("jumps in a long conversation", { timeout: 150000 }, async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "smith-next-ui-")))
  const dir = join(root, "data")
  const app = join(root, "gallery")
  const home = join(root, "smith")
  mkdirSync(app)
  if (shots) mkdirSync(shots, { recursive: true })
  const run = (...args) =>
    execFileSync(process.execPath, [cli, ...args, "--dir", dir], {
      encoding: "utf8",
      timeout: 60000,
    })
  let browser
  try {
    const at = Date.now() - 9e6
    const entries = [
      said("The very first question", at),
      answer("The very first answer.", at + 1),
      said("A question long ago", at + 2),
      // Far more than a page of answers, with nothing of the person's between.
      ...Array.from({ length: 700 }, (_, i) =>
        answer(
          `Note ${i}. ${"The cards keep their width. ".repeat(6)}`,
          at + 3 + i
        )
      ),
      said("The last question", at + 9000),
      answer(
        Array.from({ length: 30 }, (_, i) => `Closing line ${i}.`).join("\n\n"),
        at + 9001
      ),
    ].map((entry, i) => ({ id: i + 1, ...entry }))
    smithData(
      home,
      [app],
      [{ id: 1, meta: { cwd: app, name: "Long one" }, entries }]
    )
    run("start", "--port", "0")
    run("import", "--from", home)
    const engine =
      process.env.SMITH_TEST_ENGINE === "webkit" ? webkit : chromium
    browser = await engine.launch(
      engine === webkit || process.env.CHROMIUM_BIN ? {} : { channel: "chrome" }
    )
    const errors = []
    const open = async (options) => {
      const context = await browser.newContext(options)
      const page = await context.newPage()
      page.setDefaultTimeout(15000)
      page.on("pageerror", (error) => errors.push(error.message))
      await page.goto(run("login").match(/https?:\/\/\S+/)[0])
      return page
    }
    const page = await open({
      viewport: { width: 1600, height: 900 },
      reducedMotion: "reduce",
    })
    const tools = (page) => {
      const jump = (name) =>
        page.locator(
          `[data-smith-jumps] [aria-label^="${names[name]}"]:visible`
        )
      return {
        jump,
        /** Which buttons can be pressed. */
        async shown(want) {
          await page.waitForFunction(
            ([names, want]) =>
              Object.entries(names)
                .filter(([, name]) =>
                  [
                    ...document.querySelectorAll(
                      `[data-smith-jumps] [aria-label^="${name}"]`
                    ),
                  ].some((el) => el.getClientRects().length && !el.disabled)
                )
                .map(([key]) => key)
                .join() === want,
            [names, want]
          )
        },
        /** Waits until a message stands at the top. */
        async atTop(text) {
          await page.waitForFunction((text) => {
            const list = [
              ...document.querySelectorAll("[data-transcript-scroller]"),
            ].find((el) => el.getClientRects().length)
            const row = [
              ...list.querySelectorAll('[data-transcript-user="own"]'),
            ].find((el) => el.textContent.includes(text))
            const top =
              row?.getBoundingClientRect().top -
              list.getBoundingClientRect().top
            return top >= 0 && top < 90
          }, text)
        },
        capture: async (name) => {
          if (shots)
            await page.screenshot({
              path: join(shots, `${name}.png`),
              scale: "css",
            })
        },
      }
    }
    const { jump, shown, atTop, capture } = tools(page)
    const rail = page.locator("[data-coding-sidebar]")
    await rail.getByText("gallery", { exact: true }).click()
    await rail.getByText("Long one", { exact: true }).click()
    await page.getByText("Closing line 29.").waitFor()
    await shown("first,previous")
    await capture("jumps-end")

    // In one column, on the text's own measure and not the pane's edge.
    const boxes = {}
    for (const name of Object.keys(names))
      boxes[name] = await jump(name).boundingBox()
    const { first, previous, next, latest } = boxes
    assert.ok(
      first.y < previous.y && previous.y < next.y && next.y < latest.y,
      JSON.stringify(boxes)
    )
    assert.equal(new Set(Object.values(boxes).map(({ x }) => x)).size, 1)
    const text = await page
      .getByText("Closing line 29.")
      .evaluate((el) => el.closest("[data-selectable]").getBoundingClientRect())
      .then(({ x, width }) => ({ x, width }))
    const list = await page
      .locator("[data-transcript-scroller]:visible")
      .boundingBox()
    const edge = await page
      .getByText("Closing line 29.")
      .evaluate((el) => el.parentElement.getBoundingClientRect().right)
    assert.ok(latest.x >= edge, `${latest.x} is on the text, up to ${edge}`)
    assert.ok(
      latest.x + latest.width <= text.x + text.width + 32 &&
        latest.x + latest.width < list.x + list.width - 60,
      JSON.stringify({ latest, text, list })
    )

    // One of yours that is not drawn yet, and then the first message.
    await jump("previous").click()
    await atTop("The last question")
    await shown("first,previous,latest")
    await jump("previous").click()
    await atTop("A question long ago")
    await capture("jumps-middle")
    await shown("first,previous,next,latest")
    await jump("next").click()
    await atTop("The last question")
    await jump("latest").click()
    await shown("first,previous")
    await jump("first").click()
    await page.getByText("The very first question").waitFor()
    await shown("next,latest")
    await capture("jumps-first")

    // By key: from an empty composer, never over a word that is written.
    const field = page.getByRole("textbox", { name: "Message" })
    await field.click()
    await page.keyboard.press("Alt+ArrowRight")
    await atTop("A question long ago")
    await page.keyboard.press("Alt+ArrowLeft")
    await atTop("The very first question")
    await shown("first,next,latest")
    await field.fill("two words")
    await page.keyboard.press("Alt+ArrowRight")
    await page.waitForTimeout(300)
    await shown("first,next,latest")
    await page.keyboard.press("Alt+ArrowDown")
    await shown("first,previous")
    await field.fill("")

    // A tooltip says the key.
    await jump("previous").hover()
    const tip = page.locator('[data-slot="tooltip-content"]')
    await tip.waitFor()
    assert.match(await tip.innerText(), /Jump to your previous message/)
    assert.equal(await tip.locator("kbd").count(), 1)
    await capture("jumps-tooltip")
    const address = page.url()
    await page.close()

    // A phone, straight to the first message from the end.
    const phone = await open({
      ...devices["iPhone 15"],
      reducedMotion: "reduce",
    })
    const touch = tools(phone)
    await phone.goto(address)
    await phone.getByText("Closing line 29.").waitFor()
    await touch.shown("first,previous")
    await touch.capture("jumps-phone")
    // They leave the text alone, until a finger scrolls.
    const seen = () =>
      touch.jump("first").evaluate((el) => getComputedStyle(el).opacity)
    await phone.waitForFunction(() =>
      [...document.querySelectorAll('[data-smith-jump="first"]')].every(
        (el) => getComputedStyle(el).opacity === "0"
      )
    )
    await touch.capture("jumps-phone-rest")
    await phone.getByText("Closing line 29.").dispatchEvent("touchmove")
    await new Promise((done) => setTimeout(done, 300))
    assert.equal(await seen(), "1")
    await touch.jump("first").tap()
    await phone.getByText("The very first question").waitFor()
    await touch.shown("next,latest")
    // Away from the end, the way back to it stays.
    await new Promise((done) => setTimeout(done, 2500))
    await touch.jump("latest").tap()
    await touch.shown("first,previous")
    assert.deepEqual(errors, [])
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
