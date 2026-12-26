// The buttons beside the message while the agent works, and the agents' names.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { once } from "node:events"
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { chromium, devices, webkit } from "playwright-core"
import { endTerminals } from "./terminals.mjs"

const cli =
  process.env.SMITH_NEXT_TEST_CLI ??
  fileURLToPath(new URL("../bin/smith.mjs", import.meta.url))
const shots = process.env.SMITH_NEXT_SCREENSHOTS
const naming = "You write short agent names"

test("steer, queue, stop and names", { timeout: 150000 }, async () => {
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
  // Each answer streams until the test lets it end.
  const turns = []
  const asked = []
  let slow = 1500
  let title = '"Project gallery grid."'
  const model = createServer(async (req, res) => {
    let body = ""
    for await (const chunk of req) body += chunk
    if (req.url !== "/v1/chat/completions") return res.writeHead(404).end()
    res.writeHead(200, { "Content-Type": "text/event-stream" })
    const event = (content, finish_reason = null) =>
      res.write(
        `data: ${JSON.stringify({ object: "chat.completion.chunk", id: "local", created: 1, model: "smith-test", choices: [{ index: 0, delta: finish_reason ? {} : { role: "assistant", content }, finish_reason }] })}\n\n`
      )
    const end = () => {
      event("", "stop")
      res.end("data: [DONE]\n\n")
    }
    if (body.includes(naming)) {
      asked.push(body)
      const said = title
      // Long enough to see the first name.
      setTimeout(() => {
        event(said)
        end()
      }, slow)
      return
    }
    event("Working on it. ")
    const turn = { body, end, closed: false }
    res.on("close", () => (turn.closed = true))
    turns.push(turn)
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
            models: [{ id: "smith-test" }],
          },
        },
      })
    )
    run("restart", "--port", "0")
    const agent = (...args) => JSON.parse(run("agent", ...args, "--json"))
    const until = async (what, check) => {
      for (let i = 0; i < 100; i++) {
        const found = await check()
        if (found) return found
        await new Promise((done) => setTimeout(done, 150))
      }
      assert.fail(`Never: ${what}`)
    }
    const names = () => agent("list").sessions.map(({ name }) => name)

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
    const tools = (page) => {
      const button = (name) =>
        page.locator(`[data-composer-field]:visible [aria-label="${name}"]`)
      return {
        button,
        field: page
          .locator(
            '[data-message]:visible [role="textbox"], [data-message][role="textbox"]:visible'
          )
          .first(),
        shown: async (...want) => {
          for (const name of ["Follow-up", "Steer", "Stop", "Send"])
            await button(name).waitFor({
              state: want.includes(name) ? "visible" : "detached",
            })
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

    const page = await open({
      viewport: { width: 1200, height: 800 },
      reducedMotion: "reduce",
    })
    const { button, field, shown, capture } = tools(page)
    agent(
      "start",
      app,
      "Can you please build a responsive project gallery with cards that keep their width in a narrow pane? Use one column on a phone."
    )
    // The words of the message at once, then the model's name.
    await until("the first name", () =>
      names().includes("build a responsive project gallery with")
    )
    await until("the model's name", () =>
      names().includes("Project gallery grid")
    )
    assert.equal(asked.length, 1)
    assert.ok(asked[0].includes("Current folder: gallery"))

    await page
      .locator("[data-coding-sidebar]")
      .getByText("Project gallery grid")
      .click()
    await until("the first turn", () => turns.length === 1)
    await shown("Follow-up", "Steer", "Stop")
    await page.getByText("Working on it.").first().waitFor()
    assert.equal(await button("Steer").isDisabled(), true)
    assert.equal(await button("Follow-up").isDisabled(), true)
    await capture("composer-working")
    const row = async (names) => {
      const boxes = []
      for (const name of names) boxes.push(await button(name).boundingBox())
      for (const [i, box] of boxes.entries()) {
        assert.equal(box.width, boxes[0].width)
        assert.equal(box.y, boxes[0].y)
        if (i) assert.ok(box.x >= boxes[i - 1].x + boxes[i - 1].width)
      }
    }
    await row(["Follow-up", "Steer", "Stop"])

    await field.fill("Then write the tests")
    await shown("Follow-up", "Steer", "Stop")
    await button("Follow-up").hover()
    await page.locator('[data-slot="tooltip-content"]').waitFor()
    await capture("composer-written")
    await button("Follow-up").click()
    await until("an empty field", async () => !(await field.innerText()).trim())
    await field.fill("Then update the notes")
    await button("Follow-up").click()
    await until("an empty field", async () => !(await field.innerText()).trim())
    await field.fill("Use minmax for the columns")
    await button("Steer").click()
    await page.getByText("Queued (steer)").waitFor()
    await page.getByText("Then write the tests").waitFor()
    await page.getByText("Queued (follow-up)").first().waitFor()
    await capture("composer-queued")
    turns[0].end()
    // The steer goes first, then each follow-up in a turn of its own.
    const texts = [
      "Use minmax for the columns",
      "Then write the tests",
      "Then update the notes",
    ]
    for (const turn of [1, 2, 3]) {
      await until(`turn ${turn}`, () => turns.length > turn)
      for (const [i, text] of texts.entries())
        assert.equal(turns[turn].body.includes(text), i < turn, text)
      if (turn < 3) turns[turn].end()
    }

    // Escape stops with something written, and leaves it there.
    await field.fill("Not sent yet")
    await field.press("Escape")
    await shown("Send")
    assert.equal(turns[3].closed, true)
    assert.equal((await field.innerText()).trim(), "Not sent yet")
    await button("Send").click()
    await until("the next turn", () => turns.length === 5)
    await button("Stop").click()
    await shown("Send")
    assert.equal(asked.length, 1)

    // A name that someone chose while the model was thinking stays.
    title = "Wrong name"
    slow = 4000
    agent("start", app, "Fix the header")
    await until("the second name", () => asked.length === 2)
    const other = page
      .locator("[data-coding-sidebar]")
      .getByText("Fix the header")
    await other.click({ button: "right" })
    await page.getByRole("menuitem", { name: /^Rename/ }).click()
    const box = page.getByRole("textbox", { name: /name/i }).last()
    await box.fill("Mine")
    await box.press("Enter")
    await new Promise((done) => setTimeout(done, 4500))
    assert.ok(names().includes("Mine"), String(names()))
    await until("its turn", () => turns.length === 6)
    turns[5].end()

    const phone = await open({
      ...devices["iPhone 15"],
      defaultBrowserType: undefined,
      reducedMotion: "reduce",
    })
    const touch = tools(phone)
    await phone.goto(page.url())
    await touch.field.waitFor()
    await touch.field.fill("Start again")
    await touch.button("Send").tap()
    await until("the phone's turn", () => turns.length === 7)
    await touch.shown("Follow-up", "Steer", "Stop")
    await touch.field.fill("Keep the names readable")
    await phone.waitForFunction(() =>
      [...document.querySelectorAll('[aria-label="Steer"]')].some(
        (el) => el.checkVisibility() && getComputedStyle(el).opacity === "1"
      )
    )
    await touch.capture("composer-phone")
    const width = phone.viewportSize().width
    for (const name of ["Follow-up", "Steer", "Stop"]) {
      const box = await touch.button(name).boundingBox()
      assert.ok(box.width >= 36 && box.x + box.width <= width, name)
    }
    await touch.button("Steer").tap()
    await until(
      "an empty field",
      async () => !(await touch.field.innerText()).trim()
    )
    await touch.button("Stop").tap()
    await touch.shown("Send")
    assert.deepEqual(errors, [])

    // Once for each agent, also after a restart.
    const mine = agent("list").sessions.find(({ name }) => name === "Mine")
    run("restart", "--port", "0")
    agent("send", mine.id, "Go on")
    await until("a turn after the restart", () => turns.length === 8)
    await new Promise((done) => setTimeout(done, 1500))
    assert.equal(asked.length, 2)
    assert.ok(names().includes("Mine"))
  } finally {
    await browser?.close()
    try {
      run("stop")
    } catch {}
    for (const { end, closed } of turns) if (!closed) end()
    model.closeAllConnections()
    model.close()
    endTerminals(root)
    rmSync(root, { recursive: true, force: true })
  }
})
