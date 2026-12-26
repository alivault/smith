// What a phone always has: the Agent and Changes tabs, a new agent beside the
// title, Copy on your own messages, and the conversation's end after a send.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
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
const engine = process.env.SMITH_TEST_ENGINE === "webkit" ? webkit : chromium
const shots = process.env.SMITH_NEXT_SCREENSHOTS

test("the parts of a phone", { timeout: 120000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "smith-next-ui-"))
  const dir = join(root, "data")
  const project = join(root, "gallery")
  mkdirSync(project)
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: project })
  writeFileSync(join(project, "grid.css"), ".grid {}\n")
  if (shots) mkdirSync(shots, { recursive: true })
  const held = []
  const long = Array.from({ length: 40 }, (_, i) => `Line ${i + 1}.`)
  const model = createServer(async (req, res) => {
    let body = ""
    for await (const chunk of req) body += chunk
    if (!req.url.endsWith("/chat/completions")) return res.writeHead(404).end()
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
    const end = () => {
      event({}, "stop")
      res.end("data: [DONE]\n\n")
    }
    const last = JSON.stringify(JSON.parse(body).messages.at(-1))
    if (last.includes("Wait here")) {
      event({ role: "assistant", content: "I wait." })
      return held.push(end)
    }
    event({ role: "assistant", content: long.join("\n\n") })
    end()
  }).listen(0, "127.0.0.1")
  await new Promise((resolve) => model.once("listening", resolve))
  const run = (...args) =>
    execFileSync(process.execPath, [cli, ...args, "--dir", dir], {
      encoding: "utf8",
      timeout: 45000,
    })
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
    browser = await engine.launch(
      engine === chromium && !process.env.CHROMIUM_BIN
        ? { channel: "chrome" }
        : {}
    )
    // A project, made on a desktop, with an agent in it.
    const desk = await browser.newPage()
    desk.setDefaultTimeout(8000)
    await desk.goto(run("login").match(/https?:\/\/\S+/)[0])
    await desk.getByRole("button", { name: "Add project", exact: true }).click()
    await desk.getByRole("button", { name: "Choose", exact: true }).click()
    await desk.getByRole("option", { name: "Browse…", exact: true }).click()
    await desk
      .getByRole("combobox", { name: "Search…", exact: true })
      .fill(project + "/")
    await desk.getByRole("option", { name: /^Use / }).click()
    await desk.getByRole("button", { name: "Create", exact: true }).click()
    await desk
      .getByRole("link", { name: "New agent in Project", exact: true })
      .waitFor()
    await desk.close()
    const { projects } = JSON.parse(run("project", "list", "--json"))
    run(
      "agent",
      "start",
      "Name forty lines",
      "--workspace",
      projects[0].id,
      "--model",
      "smoke/smith-test"
    )
    const context = await browser.newContext({
      ...devices["iPhone 15"],
      colorScheme: process.env.SMITH_DARK === "1" ? "dark" : "light",
    })
    await context.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: async (text) => void (window.copied = text) },
      })
    })
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    const button = (name) => page.getByRole("button", { name, exact: true })
    const tab = (name) => page.getByRole("tab", { name, exact: true })
    const shot = (name) =>
      shots && page.screenshot({ path: join(shots, `${name}.png`) })
    const names = () =>
      page
        .getByRole("tab")
        .evaluateAll((all) =>
          all
            .filter((each) => each.checkVisibility())
            .map((each) => each.textContent.trim())
        )
    await page.goto(run("login").match(/https?:\/\/\S+/)[0])
    await page.locator("[data-coding-rail-open]:visible").first().waitFor()
    const { sessions } = JSON.parse(run("agent", "list", "--json"))
    await page.goto(new URL(`/at/w/${sessions[0].id}`, page.url()).href)
    await page.getByText("Line 40.").waitFor()

    // Where the agent works: the project, its branch and what changed.
    const details = page.locator("[data-title-bar-subtitle]:visible")
    await details.filter({ hasText: "Project · main · 1 change" }).waitFor()
    const name = await page
      .locator("[data-coding-title]:visible")
      .first()
      .boundingBox()
    const below = await details.boundingBox()
    assert.ok(below.y >= name.y + name.height - 4, "The details are below")

    // The tabs are there before they are open, and stay in their places.
    const fixed = ["Conversation", "Agent", "Changes"]
    assert.deepEqual(await names(), fixed)
    await shot("phone-parts")
    for (const name of ["Changes", "Agent"]) {
      await tab(name).tap()
      await page.waitForFunction(
        (name) =>
          [...document.querySelectorAll('[role="tab"]')].some(
            (each) =>
              each.ariaSelected === "true" && each.textContent.trim() === name
          ),
        name
      )
      assert.deepEqual(await names(), fixed)
      assert.equal(await button(`Close ${name}`).count(), 0)
    }
    await shot("phone-parts-agent")
    await button("Add a view").first().tap()
    const sheet = page.getByRole("dialog")
    await sheet.getByText("Files", { exact: true }).last().waitFor()
    assert.equal(await sheet.getByText("Changes", { exact: true }).count(), 0)
    await page.keyboard.press("Escape")
    await sheet.waitFor({ state: "hidden" })
    await tab("Conversation").tap()

    // Copy, on your own message.
    const list = page.locator("[data-smith-conversation]")
    await list.waitFor()
    const scroll = (top) =>
      list.evaluate((node, top) => {
        for (const each of [node, ...node.querySelectorAll("*")])
          if (
            /auto|scroll/.test(getComputedStyle(each).overflowY) &&
            each.scrollHeight > each.clientHeight + 100
          )
            each.scrollTop = top
      }, top)
    await scroll(0)
    await button("Copy message").first().tap()
    await button("Copied").waitFor()
    assert.equal(await page.evaluate(() => window.copied), "Name forty lines")

    // A send from further up shows the message.
    await scroll(0)
    await page.waitForTimeout(400)
    await page.locator('[role="textbox"]:visible').first().fill("Wait here")
    await button("Send").tap()
    await page.getByText("I wait.").waitFor()
    await page.waitForTimeout(800)
    const box = await page
      .getByText("Wait here", { exact: true })
      .last()
      .boundingBox()
    assert.ok(
      box && box.y > 90 && box.y < page.viewportSize().height - 150,
      `The sent message is at ${box?.y}`
    )
    await page
      .locator(
        '[data-placeholder^="Add a message to the queue"], [aria-placeholder^="Add a message to the queue"], [placeholder^="Add a message to the queue"]'
      )
      .first()
      .waitFor({ state: "attached" })
    await shot("phone-parts-sent")
    held.splice(0).forEach((end) => end())

    // Search in the conversation, in any case, and go to a match.
    await button("Search conversation").tap()
    const find = page.locator("[data-smith-find]")
    const field = find.getByRole("searchbox", { name: "Search messages" })
    await field.fill("nothing like it")
    await find.getByText("No matches").waitFor()
    await field.fill("FORTY")
    await find.getByText("1 match · Newest first").waitFor()
    await shot("phone-parts-find")
    await find.locator('[data-smith-find-hit="user"]').tap()
    await find.waitFor({ state: "hidden" })
    await page
      .locator('[data-transcript-user="own"]')
      .filter({ hasText: "Name forty lines" })
      .waitFor()
    await page.waitForFunction(() => {
      const row = [
        ...document.querySelectorAll('[data-transcript-user="own"]'),
      ].find((each) => each.textContent.includes("Name forty lines"))
      const top = row?.getBoundingClientRect().top
      return top > 60 && top < innerHeight - 150
    })
    await shot("phone-parts-found")

    // The same on a desktop, with the key.
    const wide = await browser.newPage()
    wide.setDefaultTimeout(8000)
    await wide.goto(run("login").match(/https?:\/\/\S+/)[0])
    await wide.goto(new URL(`/at/w/${sessions[0].id}`, wide.url()).href)
    await wide.getByText("I wait.").waitFor()
    await wide.keyboard.press("ControlOrMeta+f")
    const dialog = wide.locator("[data-smith-find]")
    await dialog.getByRole("searchbox").fill("line 1")
    await dialog.locator("mark").first().waitFor()
    if (shots) await wide.screenshot({ path: join(shots, "find-desktop.png") })
    await wide.keyboard.press("Enter")
    await dialog.waitFor({ state: "hidden" })
    await wide.getByText("Line 1.", { exact: true }).waitFor()
    await wide.close()

    // A new agent, in the same project.
    await page.getByRole("link", { name: "New agent", exact: true }).tap()
    await page.waitForURL(/~new/)
    await page.locator('[role="textbox"]:visible').first().waitFor()
    const where = page.getByRole("button", { name: /Project/ }).first()
    await where.waitFor()
    await shot("phone-parts-new")
  } finally {
    await browser?.close()
    for (const end of held) end()
    try {
      run("stop")
    } catch {}
    model.closeAllConnections()
    model.close()
    endTerminals(root)
    rmSync(root, { recursive: true, force: true })
  }
})
