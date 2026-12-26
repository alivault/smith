// What an agent's turn says, and when it doesn't: toasts on the page, system
// notifications, and the push a phone gets.
import assert from "node:assert/strict"
import { execFile, execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { chromium, devices, webkit } from "playwright-core"
import { endTerminals } from "./terminals.mjs"

const cli =
  process.env.SMITH_NEXT_TEST_CLI ??
  fileURLToPath(new URL("../bin/smith.mjs", import.meta.url))
const engine = process.env.SMITH_TEST_ENGINE === "webkit" ? webkit : chromium
const shots = process.env.SMITH_NEXT_SCREENSHOTS

test("notices of agents", { timeout: 240000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "smith-next-ui-"))
  const dir = join(root, "data")
  const project = join(root, "gallery")
  mkdirSync(project)
  if (shots) mkdirSync(shots, { recursive: true })
  const phone = []
  const server = createServer(async (req, res) => {
    let body = ""
    for await (const chunk of req) body += chunk
    if (req.url === "/phone") {
      phone.push(body)
      return res.end()
    }
    if (!req.url.endsWith("/chat/completions")) return res.writeHead(404).end()
    const { messages } = JSON.parse(body)
    const last = JSON.stringify(messages.at(-1))
    if (last.includes("Break now"))
      return res
        .writeHead(400, { "Content-Type": "application/json" })
        .end(JSON.stringify({ error: { message: "No such model" } }))
    res.writeHead(200, { "Content-Type": "text/event-stream" })
    const event = (delta, finish_reason = null) =>
      res.write(
        `data: ${JSON.stringify({
          object: "chat.completion.chunk",
          id: "local",
          created: 1,
          model: "smith-test",
          choices: [{ index: 0, delta, finish_reason }],
        })}\n\n`
      )
    const call = (name, input) => {
      event({
        role: "assistant",
        tool_calls: [
          {
            index: 0,
            id: `call_${name}`,
            type: "function",
            function: { name, arguments: JSON.stringify(input) },
          },
        ],
      })
      event({}, "tool_calls")
      res.end("data: [DONE]\n\n")
    }
    await new Promise((resolve) => setTimeout(resolve, 400))
    if (last.includes("Remind yourself"))
      return call("schedule", { in: "8s", message: "Look again" })
    if (last.includes("Ask me"))
      return call("ask_user", {
        question: "Which color?",
        options: ["Red", "Blue"],
      })
    event({ role: "assistant", content: "Done here." })
    event({}, "stop")
    res.end("data: [DONE]\n\n")
  }).listen(0, "127.0.0.1")
  await new Promise((resolve) => server.once("listening", resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  const run = (...args) =>
    execFileSync(process.execPath, [cli, ...args, "--dir", dir], {
      encoding: "utf8",
      timeout: 45000,
    })
  // The model answers from this process, so it must not be blocked.
  const go = async (...args) =>
    (
      await promisify(execFile)(
        process.execPath,
        [cli, ...args, "--dir", dir],
        { timeout: 45000 }
      )
    ).stdout
  let browser
  try {
    run("start", "--port", "0")
    writeFileSync(
      join(dir, "models.json"),
      JSON.stringify({
        providers: {
          smoke: {
            baseUrl: `${origin}/v1`,
            api: "openai-completions",
            apiKey: "smoke",
            models: [{ id: "smith-test" }],
          },
        },
      })
    )
    writeFileSync(
      join(dir, "smith-notifications.json"),
      JSON.stringify({
        ntfy: `${origin}/phone`,
        silencePhoneAtComputer: true,
      })
    )
    run("restart", "--port", "0")
    const ids = []
    for (const text of ["First agent", "Second agent", "Third agent"]) {
      const made = JSON.parse(
        await go(
          "agent",
          "start",
          project,
          text,
          "--model",
          "smoke/smith-test",
          "--wait",
          "--json"
        )
      )
      ids.push(made.id ?? made.session)
    }
    const [first, second, third] = ids
    const send = (id, text, ...more) => go("agent", "send", id, text, ...more)
    browser = await engine.launch(
      engine === chromium && !process.env.CHROMIUM_BIN
        ? { channel: "chrome" }
        : {}
    )
    const context = await browser.newContext({
      colorScheme: process.env.SMITH_DARK === "1" ? "dark" : "light",
    })
    const page = await context.newPage()
    page.setDefaultTimeout(9000)
    await page.addInitScript(() => {
      window.system = []
      window.Notification = class {
        static permission = "default"
        static requestPermission = async () =>
          (window.Notification.permission = "granted")
        constructor(title, { body, tag }) {
          Object.assign(this, { title, body, tag, open: true })
          window.system.push(this)
        }
        close() {
          this.open = false
        }
      }
    })
    await page.goto(run("login").match(/https?:\/\/\S+/)[0])
    const open = (id) => page.goto(new URL(`/at/w/${id}`, page.url()).href)
    await open(first)
    await page.getByText("Done here.").first().waitFor()
    await page.waitForTimeout(1500)

    const toasts = page.locator("[data-smith-toast]:visible")
    const system = () =>
      page.evaluate(() =>
        window.system.map(
          ({ title, open }) => `${open ? "" : "closed "}${title}`
        )
      )
    /** The window is hidden, seen beside another one, or in front. */
    const view = (at) =>
      page.evaluate((at) => {
        Object.defineProperty(document, "hidden", {
          value: at === "hidden",
          configurable: true,
        })
        document.hasFocus = () => at === "front"
        document.dispatchEvent(new Event("visibilitychange"))
        window.dispatchEvent(new Event(at === "front" ? "focus" : "blur"))
      }, at)
    const quiet = async (ms = 2500) => {
      await page.waitForTimeout(ms)
      assert.equal(await toasts.count(), 0)
    }
    const shot = (name) =>
      shots && page.screenshot({ path: join(shots, `${name}.png`) })

    // The agent that is open says it itself, in front of the person or not.
    await view("front")
    await send(first, "In front", "--wait")
    await quiet()
    await view("beside")
    await send(first, "Beside", "--wait")
    await quiet()
    await view("front")
    await quiet(500)

    // Another agent: once, and gone after a while, also when the window goes
    // and comes back.
    await send(second, "Elsewhere", "--wait")
    await toasts.waitFor()
    assert.match(await toasts.innerText(), /^Agent finished\n/)
    await shot("notices-finished")
    for (let i = 0; i < 4; i++) {
      await page.waitForTimeout(1300)
      await view("hidden")
      await page.waitForTimeout(200)
      await view("front")
    }
    await quiet(1500)

    // Without a key or a press nobody is known to be at the computer.
    assert.deepEqual(phone, Array(6).fill("An agent finished a turn."))

    // Dismissing one doesn't keep the other.
    await send(second, "Two", "--wait")
    await send(third, "Two", "--wait")
    await page.waitForFunction(
      () => document.querySelectorAll("[data-smith-toast]").length === 2
    )
    await shot("notices-two")
    const before = phone.length
    await toasts.first().getByRole("button", { name: "Dismiss" }).click()
    await page.mouse.move(5, 300)
    await page.waitForTimeout(6000)
    await quiet(0)

    // Messages in the queue are one turn.
    await page.evaluate(() => {
      window.seen = new Set()
      new MutationObserver(() => {
        for (const each of document.querySelectorAll("[data-smith-toast]"))
          window.seen.add(each)
      }).observe(document.body, { childList: true, subtree: true })
    })
    for (const text of ["One", "Two", "Three"]) await send(second, text)
    await go("agent", "wait", second)
    await toasts.waitFor()
    await page.waitForTimeout(2000)
    assert.equal(await page.evaluate(() => window.seen.size), 1)

    // A press opens the agent, and its notice is gone.
    await toasts.getByRole("button", { name: /^Open/ }).click()
    await page.waitForURL(new RegExp(second))
    await quiet(500)

    // It failed.
    await send(third, "Break now")
    await toasts.waitFor()
    assert.match(await toasts.innerText(), /^Agent stopped with an error\n/)
    assert.equal(await toasts.getAttribute("data-smith-toast"), "error")
    await shot("notices-failed")
    await toasts.getByRole("button", { name: "Dismiss" }).click()

    // Its own timer brings it back: only the end is news.
    await send(first, "Remind yourself")
    await page.waitForTimeout(5000)
    await quiet(0)
    await toasts.waitFor()
    await page.waitForTimeout(200)
    await toasts.getByRole("button", { name: "Dismiss" }).click()

    // A question stays longer, and goes once it is answered.
    await send(third, "Ask me")
    await toasts.waitFor()
    assert.match(await toasts.innerText(), /^Agent needs your answer\n/)
    await shot("notices-question")
    const { question } = JSON.parse(await go("agent", "show", third, "--json"))
    await go(
      "agent",
      "answer",
      third,
      question.questionId ?? question.id,
      "Red"
    )
    await page
      .locator('[data-smith-toast="warning"]')
      .waitFor({ state: "detached", timeout: 6000 })
    await toasts.waitFor()
    await toasts.getByRole("button", { name: "Dismiss" }).click()

    // Elsewhere on the computer the system says it, and not the page again.
    await page.keyboard.press("ControlOrMeta+k")
    await page.keyboard.type("Notification settings")
    await page.getByText("Notification settings…", { exact: true }).click()
    const settings = page.locator("[data-smith-notification-settings]")
    await settings.getByRole("switch", { name: "Browser" }).click()
    await shot("notices-settings")
    await page.keyboard.press("Escape")
    await settings.waitFor({ state: "hidden" })
    await view("hidden")
    await send(third, "Away", "--wait")
    await page.waitForFunction(() => window.system.length === 1)
    assert.deepEqual(await system(), ["Smith · Agent finished"])
    await view("front")
    await quiet(500)
    await page.evaluate(() => window.system[0].onclick())
    await page.waitForURL(new RegExp(third))
    assert.deepEqual(await system(), ["closed Smith · Agent finished"])

    // A press on a push reaches the open page, which goes to that agent.
    const pressed = (path) =>
      page.evaluate(
        (path) =>
          navigator.serviceWorker.dispatchEvent(
            new MessageEvent("message", { data: { type: "smith:open", path } })
          ),
        path
      )
    await pressed(`/at/w/${first}/../../settings`)
    await page.waitForTimeout(500)
    assert.match(page.url(), new RegExp(third))
    await pressed(`/at/w/${first}`)
    await page.waitForURL(new RegExp(first))

    // Nothing went to the phone since the first press at the computer.
    assert.equal(phone.length, before)

    // The same toast on a phone, below its tabs.
    const small = await browser.newContext({
      ...devices["iPhone 15"],
      colorScheme: process.env.SMITH_DARK === "1" ? "dark" : "light",
    })
    const hand = await small.newPage()
    hand.setDefaultTimeout(9000)
    await hand.goto(run("login").match(/https?:\/\/\S+/)[0])
    await hand.goto(new URL(`/at/w/${first}`, hand.url()).href)
    await hand.getByText("Done here.").first().waitFor()
    await hand.waitForTimeout(1500)
    await send(second, "On the phone", "--wait")
    const note = hand.locator("[data-smith-toast]")
    await note.waitFor()
    await hand.waitForTimeout(400)
    if (shots) await hand.screenshot({ path: join(shots, "notices-phone.png") })
    const box = await note.boundingBox()
    const strip = await hand.getByRole("tablist").first().boundingBox()
    assert.ok(box.y >= strip.y + strip.height, "It covers the tabs")
    assert.ok(box.x >= 0 && box.x + box.width <= hand.viewportSize().width)
    await note.getByRole("button", { name: /^Open/ }).tap()
    await hand.waitForURL(new RegExp(second))
    await note.waitFor({ state: "detached" })
  } finally {
    await browser?.close()
    try {
      run("stop")
    } catch {}
    server.closeAllConnections()
    server.close()
    endTerminals(root)
    rmSync(root, { recursive: true, force: true })
  }
})
