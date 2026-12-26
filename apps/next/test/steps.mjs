// The agent's steps in the conversation: each opens in place, and a turn that
// is over keeps them under "Worked for".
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
const isWebkit = process.env.SMITH_TEST_ENGINE === "webkit"

const field = (number, bytes) => [number * 8 + 2, bytes.length, ...bytes]
/** A signature that starts like Anthropic's. */
const signature = (kind) =>
  Buffer.from([
    0x08,
    0x04,
    ...field(2, field(1, [0x08, 0x14, ...field(8, [...Buffer.from(kind)])])),
  ]).toString("base64")
/** Claude: it thinks, says what it does (as thinking), and runs something. */
function narrate(res, body) {
  res.writeHead(200, { "Content-Type": "text/event-stream" })
  const send = (type, more) =>
    res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...more })}\n\n`)
  const block = (index, content_block, ...deltas) => {
    send("content_block_start", { index, content_block })
    for (const delta of deltas) send("content_block_delta", { index, delta })
    send("content_block_stop", { index })
  }
  const think = (index, thinking, kind) =>
    block(
      index,
      { type: "thinking", thinking: "", signature: "" },
      { type: "thinking_delta", thinking },
      { type: "signature_delta", signature: signature(kind) }
    )
  const usage = { input_tokens: 1, output_tokens: 1 }
  send("message_start", {
    message: {
      id: "m",
      type: "message",
      role: "assistant",
      model: "smith-claude",
      content: [],
      usage,
    },
  })
  const over = body.includes('"tool_result"')
  if (over)
    block(
      0,
      { type: "text", text: "" },
      { type: "text_delta", text: "All done." }
    )
  else {
    think(0, "A private thought.", "thinking")
    think(1, "Now I look at the folder.", "narration")
    block(
      2,
      { type: "tool_use", id: "toolu_1", name: "bash", input: {} },
      { type: "input_json_delta", partial_json: '{"command":"ls"}' }
    )
  }
  send("message_delta", {
    delta: { stop_reason: over ? "end_turn" : "tool_use" },
    usage,
  })
  send("message_stop", {})
  res.end()
}

test("steps open in place", { timeout: 150000 }, async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "smith-next-ui-")))
  const dir = join(root, "data")
  const app = join(root, "gallery")
  mkdirSync(app)
  writeFileSync(join(app, "grid.css"), ".grid {\n  display: grid;\n}\n")
  if (shots) mkdirSync(shots, { recursive: true })
  const run = (...args) =>
    execFileSync(process.execPath, [cli, ...args, "--dir", dir], {
      encoding: "utf8",
      timeout: 60000,
    })
  // The test says what each request of the agent is answered with.
  const requests = []
  const model = createServer(async (req, res) => {
    let body = ""
    for await (const chunk of req) body += chunk
    if (req.url.startsWith("/v1/messages")) return narrate(res, body)
    if (req.url !== "/v1/chat/completions") return res.writeHead(404).end()
    res.writeHead(200, { "Content-Type": "text/event-stream" })
    const event = (delta, finish_reason = null) =>
      res.write(
        `data: ${JSON.stringify({ object: "chat.completion.chunk", id: "local", created: 1, model: "smith-test", choices: [{ index: 0, delta, finish_reason }] })}\n\n`
      )
    const end = (reason = "stop") => {
      event({}, reason)
      res.end("data: [DONE]\n\n")
    }
    if (body.includes("You write short agent names")) {
      event({ role: "assistant", content: "Grid work" })
      return end()
    }
    requests.push({
      think: (text) => event({ role: "assistant", reasoning_content: text }),
      say: (text) => event({ role: "assistant", content: text }),
      call: (id, name, args) =>
        event({
          tool_calls: [
            {
              index: 0,
              id,
              type: "function",
              function: { name, arguments: JSON.stringify(args) },
            },
          ],
        }),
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
            models: [{ id: "smith-test", reasoning: true }],
          },
          claude: {
            baseUrl: `http://127.0.0.1:${model.address().port}`,
            api: "anthropic-messages",
            apiKey: "smoke",
            models: [{ id: "smith-claude", reasoning: true }],
          },
        },
      })
    )
    run("restart", "--port", "0")
    const request = async (n) => {
      for (let i = 0; i < 100 && requests.length < n; i++)
        await new Promise((done) => setTimeout(done, 100))
      assert.equal(requests.length, n)
      return requests[n - 1]
    }
    const until = async (check) => {
      for (let i = 0; i < 50; i++) {
        if (await check()) return
        await new Promise((done) => setTimeout(done, 100))
      }
      assert.fail(`Never: ${check}`)
    }
    const engine = isWebkit ? webkit : chromium
    browser = await engine.launch(
      isWebkit || process.env.CHROMIUM_BIN ? {} : { channel: "chrome" }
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
    const capture = async (page, name) => {
      if (shots)
        await page.screenshot({
          path: join(shots, `${name}.png`),
          scale: "css",
        })
    }
    const page = await open({
      viewport: { width: 1200, height: 800 },
      reducedMotion: "reduce",
      colorScheme: process.env.SMITH_DARK ? "dark" : "light",
    })
    const { session, id = session } = JSON.parse(
      run(
        "agent",
        "start",
        app,
        "Check the grid",
        "--model",
        "smoke/smith-test",
        "--json"
      )
    )
    assert.ok(id)
    await page.locator("[data-coding-sidebar]").getByText("Grid work").click()
    const steps = page.locator("[data-transcript-step]:visible")
    const line = (name) =>
      steps.filter({ hasText: name }).first().getByRole("button").first()
    const worked = page.locator("[data-smith-work-trigger]:visible")

    let turn = await request(1)
    turn.think("The grid may need **minmax**.\n\nI read the file first.")
    await line("Thinking").waitFor()
    // Closed until asked for, also while it is written.
    assert.equal(await line("Thinking").getAttribute("aria-expanded"), "false")
    // One word and how long it takes, which counts up. No part of the text.
    const words = (row) =>
      row.evaluate((el) => el.innerText.replace(/\s+/g, " ").trim())
    await until(async () =>
      /^Thinking [1-9]s$/.test(await words(line("Thinking")))
    )
    await capture(page, "steps-thinking")
    await line("Thinking").click()
    await page.getByText("I read the file first.").waitFor()
    turn.think(" Then I run the check.")
    await page.getByText("Then I run the check.").waitFor()
    await steps.locator("strong").filter({ hasText: "minmax" }).waitFor()
    turn.call("call_read", "read", { path: "grid.css" })
    turn.end("tool_calls")

    turn = await request(2)
    await line("grid.css").waitFor()
    // It keeps its time.
    assert.match(await words(line("Thinking")), /^Thinking [1-9]\.\ds$/)
    await page.locator("[data-smith-working]:visible").waitFor()
    // One spinner, and nothing of Roam's own mark behind it, in both themes.
    const mark = page.locator("[data-smith-working]:visible [data-working]")
    await mark.locator("svg").waitFor()
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme, reducedMotion: "no-preference" })
      assert.deepEqual(
        await mark.evaluate((el) => [
          getComputedStyle(el).backgroundImage,
          getComputedStyle(el).animationName,
          getComputedStyle(el.querySelector("svg")).animationName,
        ]),
        ["none", "none", "smith-spin"]
      )
    }
    await page.emulateMedia({
      colorScheme: process.env.SMITH_DARK ? "dark" : "light",
      reducedMotion: "reduce",
    })
    turn.say("The file is short. Now the check.")
    turn.call("call_bash", "bash", {
      command: "printf 'line %s\\n' $(seq 1 40); exit 3",
    })
    turn.end("tool_calls")

    turn = await request(3)
    await page.getByText("Now the check.").waitFor()
    const bash = line("printf")
    await bash.click()
    await page.waitForTimeout(800)
    await capture(page, "steps-working")
    await page.getByText("line 40").first().waitFor()
    assert.equal(await worked.count(), 0)
    assert.equal(
      await page.locator("[data-transcript-steps]:visible").count(),
      0,
      "No pane of its own"
    )
    turn.say("The grid is fine.")
    await page.getByText("The grid is fine.").waitFor()
    assert.equal(await worked.count(), 0)
    turn.end()

    // Over: one line, and the answer.
    await worked.waitFor()
    assert.match(await worked.innerText(), /^Worked for \d+s$/)
    await steps.first().waitFor({ state: "detached" })
    assert.equal(await page.getByText("Now the check.").count(), 0)
    assert.equal(await page.locator("[data-smith-working]").count(), 0)
    // All of it is in view again, so there is nothing to jump to.
    await page
      .locator('[data-smith-jumps] [aria-label^="Jump to latest"]:disabled')
      .waitFor({ state: "attached" })
    await capture(page, "steps-worked")

    // What was open in it still is. The line stays where it was pressed.
    const place = async (what) => (await what.boundingBox()).y
    const settle = () => page.waitForTimeout(500)
    const before = await place(worked)
    await worked.click()
    await page.getByText("Now the check.").waitFor()
    await settle()
    assert.equal(await line("printf").getAttribute("aria-expanded"), "true")
    assert.equal(await line("grid.css").getAttribute("aria-expanded"), "false")
    assert.ok(Math.abs((await place(worked)) - before) < 2)
    await capture(page, "steps-opened")
    const at = await place(line("grid.css"))
    await line("grid.css").click()
    await page.getByText("display: grid").first().waitFor()
    await settle()
    assert.ok(Math.abs((await place(line("grid.css"))) - at) < 2)
    await capture(page, "steps-file")
    await worked.click()
    await steps.first().waitFor({ state: "detached" })
    await settle()

    // The next turn has its own line, and leaves the first one closed.
    const field = page.locator('[data-message][role="textbox"]:visible').first()
    await field.fill("And the header?")
    await field.press("Enter")
    turn = await request(4)
    assert.equal(await worked.count(), 1)
    turn.call("call_ls", "bash", { command: "ls" })
    turn.end("tool_calls")
    turn = await request(5)
    await line("ls").waitFor()
    assert.equal(await worked.count(), 1)
    turn.say("The header is fine too.")
    turn.end()
    await page.waitForFunction(
      () => document.querySelectorAll("[data-smith-work-trigger]").length === 2
    )
    await page.reload()
    await page.getByText("The header is fine too.").waitFor()
    assert.equal(await worked.count(), 2)
    const list = page.locator("[data-transcript-scroller]:visible")
    assert.ok(
      await list.evaluate(
        (el) =>
          el.hasAttribute("data-reversed") ||
          el.scrollHeight - el.clientHeight - el.scrollTop < 2
      )
    )

    // At the level "Every step" nothing folds.
    await page.keyboard.press("ControlOrMeta+k")
    await page.keyboard.type("Detail level")
    await page.getByRole("option", { name: /^Detail level/ }).click()
    await page.getByRole("option", { name: /^Every step/ }).click()
    await line("printf").waitFor()
    assert.equal(await worked.count(), 0)
    // Thinking is open at this level, until the reader closes it.
    await steps.locator("strong").filter({ hasText: "minmax" }).waitFor()
    await capture(page, "steps-every")
    await line("Thinking").click()
    await steps.locator("strong").waitFor({ state: "detached" })
    await page.keyboard.press("ControlOrMeta+k")
    await page.keyboard.type("Detail level")
    await page.getByRole("option", { name: /^Detail level/ }).click()
    await page.getByRole("option", { name: /^Standard/ }).click()
    await worked.first().waitFor()

    // What the model says between its calls is text, also when it comes as
    // thinking. Only the thought is a line.
    const talk = JSON.parse(
      run(
        "agent",
        "start",
        app,
        "Look around",
        "--model",
        "claude/smith-claude",
        "--json"
      )
    )
    await page.goto(page.url().replace(session ?? id, talk.session ?? talk.id))
    await page.getByText("All done.").waitFor()
    await worked.click()
    await page
      .locator("[data-transcript-markdown]:visible")
      .filter({ hasText: "Now I look at the folder." })
      .waitFor()
    assert.match(await words(line("Thinking")), /^Thinking \d+ms$/)
    await line("Thinking").click()
    const thought = page.locator("[data-smith-thinking]:visible")
    assert.equal((await thought.innerText()).trim(), "A private thought.")
    await capture(page, "steps-narration")
    await page.goBack()

    const phone = await open({
      ...devices["iPhone 15"],
      reducedMotion: "reduce",
    })
    await phone.goto(page.url())
    const tap = phone.locator("[data-smith-work-trigger]:visible")
    await tap.first().tap()
    const read = phone
      .locator("[data-transcript-step]:visible")
      .filter({ hasText: "grid.css" })
      .getByRole("button")
      .first()
    assert.ok((await read.boundingBox()).height >= 40)
    await read.tap()
    await phone.getByText("display: grid").first().waitFor()
    await phone.waitForTimeout(400)
    await capture(phone, "steps-phone")
    assert.equal(
      await phone.evaluate(() => document.documentElement.scrollWidth),
      phone.viewportSize().width
    )
    // The output of a step that is folded away is found, and the message it
    // came after is shown. Also on a narrow phone.
    await phone.setViewportSize({ width: 320, height: 640 })
    await phone.getByRole("button", { name: "Search conversation" }).tap()
    const find = phone.locator("[data-smith-find]")
    await find.getByRole("searchbox").fill("DISPLAY: grid")
    await find.locator('[data-smith-find-hit="tool"]').first().tap()
    await find.waitFor({ state: "hidden" })
    await phone.waitForURL(/~entry/)
    await phone.waitForTimeout(500)
    await capture(phone, "steps-found")
    assert.equal(
      await phone.getByText("This message is unavailable.").count(),
      0
    )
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
