// Attached pictures in the message box. A local model says what it was sent.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { once } from "node:events"
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { chromium, devices, webkit } from "playwright-core"
import { endTerminals } from "./terminals.mjs"

const cli = new URL("../bin/smith.mjs", import.meta.url).pathname
const shots = process.env.SMITH_NEXT_SCREENSHOTS
const isWebkit = process.env.SMITH_TEST_ENGINE === "webkit"

test("attached pictures", { timeout: 170000 }, async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "smith-next-ui-")))
  const dir = join(root, "data")
  const app = join(root, "gallery")
  mkdirSync(app)
  if (shots) mkdirSync(shots, { recursive: true })
  const run = (...args) =>
    execFileSync(process.execPath, [cli, ...args, "--dir", dir], {
      encoding: "utf8",
      timeout: 60000,
    })
  const turns = []
  const model = createServer(async (req, res) => {
    let body = ""
    for await (const chunk of req) body += chunk
    if (req.url !== "/v1/chat/completions") return res.writeHead(404).end()
    res.writeHead(200, { "Content-Type": "text/event-stream" })
    const event = (delta, finish_reason = null) =>
      res.write(
        `data: ${JSON.stringify({ object: "chat.completion.chunk", id: "local", created: 1, model: "smith-test", choices: [{ index: 0, delta, finish_reason }] })}\n\n`
      )
    const naming = body.includes("You write short agent names")
    event({ role: "assistant", content: naming ? "Card shadows" : "I see it." })
    const end = () => {
      event({}, "stop")
      res.end("data: [DONE]\n\n")
    }
    if (naming) return end()
    turns.push({
      last: JSON.parse(body).messages.findLast(({ role }) => role === "user")
        .content,
      end,
    })
  }).listen(0, "127.0.0.1")
  await once(model, "listening")
  let browser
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
            models: [{ id: "smith-test", input: ["text", "image"] }],
          },
        },
      })
    )
    run("restart", "--port", "0")
    browser = await (isWebkit ? webkit : chromium).launch(
      isWebkit || process.env.CHROMIUM_BIN ? {} : { channel: "chrome" }
    )
    // Pictures of several shapes.
    const painter = await browser.newPage()
    const paint = async (name, width, height, color) => {
      await painter.setViewportSize({ width, height })
      await painter.setContent(
        `<body style="margin:0;height:100vh;background:linear-gradient(135deg,${color},#fff)"><div style="margin:12% auto;width:60%;height:50%;border-radius:12px;background:#fff;box-shadow:0 8px 24px #0006">`
      )
      await painter.screenshot({ path: join(root, name) })
      return join(root, name)
    }
    const wide = await paint("wide.png", 1400, 500, "#07f")
    const card = await paint("card.png", 800, 600, "#f59e0b")
    const tall = await paint("tall.png", 400, 900, "#22c55e")
    const notes = join(root, "notes.txt")
    writeFileSync(notes, "Rounded corners.\n")
    await painter.close()

    const errors = []
    const open = async (options) => {
      const context = await browser.newContext(options)
      const page = await context.newPage()
      page.setDefaultTimeout(15000)
      page.on("pageerror", (error) => errors.push(error.message))
      await page.goto(run("login").match(/https?:\/\/\S+/)[0])
      return page
    }
    const tools = (page) => {
      const pictures = page.locator("[data-smith-picture]:visible")
      return {
        pictures,
        field: page
          .locator(
            '[data-message]:visible [role="textbox"], [data-message][role="textbox"]:visible'
          )
          .first(),
        async attach(...files) {
          const chooser = page.waitForEvent("filechooser")
          await page.locator("[data-composer-attach]:visible").click()
          await (await chooser).setFiles(files)
        },
        /** So many are there, uploaded and drawn. */
        async shown(count) {
          await page.waitForFunction((count) => {
            const all = [
              ...document.querySelectorAll("[data-smith-picture]"),
            ].filter((el) => el.checkVisibility())
            return (
              all.length === count &&
              all.every(
                (el) =>
                  !el.querySelector("[data-smith-uploading]") &&
                  el.querySelector("img")?.naturalWidth > 0
              )
            )
          }, count)
        },
        async capture(name) {
          if (shots)
            await page.screenshot({
              path: join(shots, `${name}.png`),
              scale: "css",
            })
        },
        send: page.locator("[data-composer-send]:visible"),
        chips: page.locator("[data-message]:visible [data-chip-id]"),
      }
    }
    const until = async (what, check) => {
      for (let i = 0; i < 100; i++) {
        if (await check()) return
        await new Promise((done) => setTimeout(done, 100))
      }
      assert.fail(`Never: ${what}`)
    }
    const page = await open({
      viewport: { width: 1200, height: 800 },
      reducedMotion: "reduce",
      colorScheme: process.env.SMITH_DARK ? "dark" : "light",
    })
    const { session, id = session } = JSON.parse(
      run("agent", "start", app, "Look at the cards", "--json")
    )
    await until("the first turn", () => turns.length === 1)
    turns[0].end()
    await page
      .locator("[data-coding-sidebar]")
      .getByText("Card shadows")
      .click()
    assert.ok(id)
    const { pictures, field, attach, shown, capture, send, chips } = tools(page)
    await field.waitFor()
    assert.equal(await send.isDisabled(), true)

    // Pictures stand above the text. Another file stays a chip in it.
    await attach(wide, card, tall)
    await shown(3)
    assert.equal(await chips.count(), 0)
    assert.equal((await field.innerText()).trim(), "")
    assert.equal(await send.isDisabled(), false)
    await page.keyboard.type("Match these shadows")
    assert.equal((await field.innerText()).trim(), "Match these shadows")
    await capture("pictures")
    const text = await field.boundingBox()
    for (const picture of await pictures.all()) {
      const box = await picture.boundingBox()
      assert.ok(box.y + box.height <= text.y + 1)
      assert.ok(Math.abs(box.height - 80) < 1 && box.width <= 240)
    }
    await attach(notes)
    await chips.filter({ hasText: "notes.txt" }).waitFor()
    await shown(3)
    // Its own button removes one.
    await page.getByRole("button", { name: "Remove card.png" }).click()
    await shown(2)
    // Backspace takes the text first, then the last picture.
    await field.press("ControlOrMeta+a")
    await field.press("Backspace")
    await shown(2)
    await field.press("Backspace")
    await shown(1)
    assert.equal(await pictures.getAttribute("title"), "wide.png")

    // A pasted one goes there too.
    await field.evaluate(
      (el, bytes) => {
        const data = new DataTransfer()
        data.items.add(
          new File(
            [Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))],
            "image.png",
            {
              type: "image/png",
            }
          )
        )
        el.dispatchEvent(
          new ClipboardEvent("paste", {
            clipboardData: data,
            bubbles: true,
            cancelable: true,
          })
        )
      },
      readFileSync(card, "base64")
    )
    await shown(2)
    await page.keyboard.type("Use these ")

    // They are still there after a reload, from the machine.
    await page.reload()
    await field.waitFor()
    await shown(2)
    assert.match(await field.innerText(), /^Use these\s*$/)
    await field.click()
    await page.keyboard.press("End")
    await page.keyboard.type("two")
    await send.click()
    await until("the pictures' turn", () => turns.length === 2)
    await until("an empty box", async () => (await pictures.count()) === 0)
    assert.equal(
      turns[1].last.filter(({ type }) => type === "image_url").length,
      2
    )
    assert.match(
      JSON.stringify(turns[1].last),
      /Use these two @wide\.png @image\.png/
    )

    // The message shows them too, below its words, and large on a press.
    const sent = page.locator("[data-smith-sent-pictures]:visible")
    await until("two sent pictures", () =>
      sent
        .locator("img")
        .evaluateAll(
          (all) => all.length === 2 && all.every((el) => el.naturalWidth > 0)
        )
    )
    const bubble = page
      .locator('[data-transcript-user="own"]:visible > :first-child')
      .last()
    assert.ok(!/@|Upload/.test(await bubble.innerText()))
    assert.match(await bubble.innerText(), /^Use these two/)
    await capture("pictures-sent")
    await sent.getByRole("button", { name: "Open image.png" }).click()
    const large = page.locator("[data-transcript-viewer]")
    await large.getByText(/2.*2/).first().waitFor()
    await until("the pressed one, large", () =>
      large.evaluate((el) =>
        [...el.querySelectorAll("img")].some((img) => {
          const box = img.getBoundingClientRect()
          return (
            img.alt === "image.png" &&
            box.width > 500 &&
            box.left >= 0 &&
            box.right <= innerWidth &&
            getComputedStyle(el).opacity === "1"
          )
        })
      )
    )
    await capture("pictures-large")
    await page.keyboard.press("Escape")
    await large.waitFor({ state: "detached" })

    // Alone, and queued while the agent works. Edit brings it back.
    await attach(tall)
    await shown(1)
    await page
      .locator('[data-composer-field]:visible [aria-label="Follow-up"]')
      .click()
    const queued = page.locator('[data-row-key^="q:"]:visible')
    await queued.waitFor()
    await sent.nth(1).locator("img").waitFor()
    await capture("pictures-queued")
    await until("an empty box", async () => (await pictures.count()) === 0)
    await queued.locator('[data-transcript-action="edit"]').click()
    await shown(1)
    assert.equal((await field.innerText()).trim(), "")
    await page.getByRole("button", { name: "Remove tall.png" }).click()
    turns[1].end()
    await send.waitFor()

    // One that doesn't arrive says so, and can be removed.
    await page.evaluate(() => {
      const { send } = XMLHttpRequest.prototype
      XMLHttpRequest.prototype.send = function () {
        XMLHttpRequest.prototype.send = send
        this.dispatchEvent(new ProgressEvent("error"))
      }
    })
    await attach(card)
    await page.locator('[data-smith-picture="failed"]:visible').waitFor()
    await capture("pictures-failed")
    await page.getByRole("button", { name: "Retry" }).click()
    await shown(1)
    await page.getByRole("button", { name: "Remove card.png" }).click()

    // A new agent holds them until it is there.
    await page
      .getByRole("link", { name: /^New agent/ })
      .first()
      .click()
    await page.locator("[data-coding-start-composer]:visible").waitFor()
    await field.waitFor()
    await attach(wide)
    await shown(1)
    await capture("pictures-start")
    await page.keyboard.type("Start from this")
    await send.click()
    await until("the new agent's turn", () => turns.length === 3)
    assert.equal(
      turns[2].last.filter(({ type }) => type === "image_url").length,
      1
    )
    turns[2].end()

    const phone = await open({
      ...devices["iPhone 15"],
      defaultBrowserType: undefined,
      reducedMotion: "reduce",
    })
    const touch = tools(phone)
    await phone.goto(page.url())
    await touch.field.waitFor()
    // Another device has it from the machine.
    await until("the sent picture on the phone", () =>
      phone
        .locator("[data-smith-sent-pictures]:visible img")
        .evaluateAll((all) => all[0]?.naturalWidth > 0)
    )
    await touch.attach(wide, card, tall)
    await touch.shown(3)
    await touch.field.fill("And on a phone")
    await touch.shown(3)
    await touch.capture("pictures-phone")
    // They scroll in their line, and the page doesn't.
    assert.ok(
      await phone
        .locator("[data-smith-pictures]:visible")
        .evaluate(
          (el) =>
            el.scrollWidth > el.clientWidth &&
            document.documentElement.scrollWidth <= innerWidth
        )
    )
    await phone.getByRole("button", { name: "Remove wide.png" }).tap()
    await touch.shown(2)
    assert.deepEqual(errors, [])
  } finally {
    await browser?.close()
    try {
      run("stop")
    } catch {}
    model.closeAllConnections()
    model.close()
    endTerminals(root)
    rmSync(root, { recursive: true, force: true })
  }
})
