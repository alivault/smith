// Bringing projects and agents over from Smith, into a real server.
import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import {
  existsSync,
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
import { fileURLToPath } from "node:url"
import { chromium, webkit, devices } from "playwright-core"
import { answer, call, result, said, smithData } from "./smith-fixture.mjs"
import { endTerminals } from "./terminals.mjs"

const cli =
  process.env.SMITH_NEXT_TEST_CLI ??
  fileURLToPath(new URL("../bin/smith.mjs", import.meta.url))
const shots = process.env.SMITH_NEXT_SCREENSHOTS
const day = 86400000

test("projects and agents of Smith", { timeout: 120000 }, async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "smith-next-ui-")))
  const dir = join(root, "data")
  const app = join(root, "gallery")
  const home = join(root, "smith")
  const folders = [app, join(root, "website"), join(root, "atlas")]
  folders.forEach((folder) => mkdirSync(folder))
  if (shots) mkdirSync(shots, { recursive: true })
  const run = (...args) =>
    execFileSync(process.execPath, [cli, ...args, "--dir", dir], {
      encoding: "utf8",
      timeout: 60000,
    })
  const list = () => JSON.parse(run("agent", "list", "--json")).sessions
  const asked = []
  const model = createServer(async (request, response) => {
    let body = ""
    for await (const part of request) body += part
    asked.push(JSON.parse(body).messages)
    response.writeHead(200, { "content-type": "text/event-stream" })
    for (const choice of [
      { delta: { role: "assistant", content: "Still here." } },
      { delta: {}, finish_reason: "stop" },
    ])
      response.write(
        `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "none", choices: [{ index: 0, ...choice }] })}\n\n`
      )
    response.end("data: [DONE]\n\n")
  })
  await new Promise((ready) => model.listen(0, "127.0.0.1", ready))
  let browser
  try {
    const at = Date.now() - 3 * day
    smithData(home, folders, [
      {
        id: 1,
        meta: { cwd: app, name: "Fix the header", lastMessageAt: at + 4 },
        model: { provider: "local", modelId: "none" },
        todos: [{ id: "1", text: "Check it on a phone", status: "active" }],
        entries: [
          { id: 11, ...said("The header\u2028is too tall", at) },
          {
            id: 12,
            ...answer([call("a", "bash", { command: "ls" })], at + 1),
          },
          { id: 13, ...result("a", "bash", "header.css", at + 2) },
          { id: 14, ...answer("The header is lower now.", at + 3) },
          // Smith was still at work.
          {
            id: 15,
            ...answer([call("b", "bash", { command: "sleep" })], at + 4),
          },
        ],
      },
      {
        id: 2,
        meta: { cwd: app, name: "Old question", archived: true },
        model: { provider: "nobody", modelId: "gone" },
        entries: [
          { id: 21, ...said("Which pomegranate color?", at - day) },
          { id: 22, ...answer("Red.", at - day) },
        ],
      },
    ])
    run("start", "--port", "0")
    const { port } = model.address()
    writeFileSync(
      join(dir, "models.json"),
      JSON.stringify({
        providers: {
          local: {
            baseUrl: `http://127.0.0.1:${port}/v1`,
            api: "openai-completions",
            apiKey: "x",
            models: [{ id: "none" }],
          },
        },
      })
    )
    run("restart", "--port", "0")

    const database = join(home, "smith.sqlite")
    const before = readFileSync(database)
    assert.match(run("import", "--from", home, "--dry-run"), /1 agents, 1 arch/)
    assert.deepEqual(list(), [])
    assert.match(run("import", "--from", home), /Brought over 2 agents/)
    assert.deepEqual(readFileSync(database), before)
    assert.ok(!existsSync(join(dir, "smith-import")))

    run("restart", "--port", "0")
    // Read, with its own date, and the archived one only in the archive.
    const [agent, ...others] = list()
    assert.equal(others.length, 0)
    assert.equal(agent.name, "Fix the header")
    assert.equal(agent.touchedAt, at + 3)
    assert.equal(agent.attention, "none")
    const { hits } = JSON.parse(run("agent", "search", "tall", "--json"))
    assert.equal(hits[0]?.session, agent.id)

    const archived = JSON.parse(
      run("agent", "search", "pomegranate", "--json")
    ).hits
    assert.equal(archived[0]?.archived, true, JSON.stringify(archived))
    browser =
      process.env.SMITH_TEST_ENGINE === "webkit"
        ? await webkit.launch()
        : await chromium.launch(
            process.env.CHROMIUM_BIN ? {} : { channel: "chrome" }
          )
    const page = await browser.newPage({
      viewport: { width: 1380, height: 860 },
    })
    page.setDefaultTimeout(8000)
    const errors = []
    page.on("pageerror", (error) => errors.push(error.message))
    await page.goto(run("login").match(/https?:\/\/\S+/)[0])
    const rail = page.locator("[data-coding-sidebar]")
    const ordered = async (expected) =>
      page.waitForFunction((names) => {
        const rows = [
          ...document.querySelectorAll(
            "[data-coding-sidebar] [data-coding-row-name]"
          ),
        ]
          .map((el) => el.textContent.trim())
          .filter((name) => names.includes(name))
        return rows.join() === names.join()
      }, expected)
    await ordered(["gallery", "website", "atlas"])
    const project = (name) => rail.getByText(name, { exact: true })
    await project("atlas").dragTo(project("gallery"))
    await ordered(["atlas", "gallery", "website"])
    await page.reload()
    await ordered(["atlas", "gallery", "website"])
    if (shots)
      await page.screenshot({
        path: join(shots, "ordered.png"),
        clip: { x: 0, y: 0, width: 304, height: 420 },
      })
    await project("gallery").click()
    await rail.getByText("Fix the header", { exact: true }).click()
    await page.getByText("The header is lower now.").waitFor()
    assert.equal(await rail.locator('[data-state="unread"]').count(), 0)
    await page.getByRole("textbox").last().fill("Is it done?")
    await page.keyboard.press("Enter")
    await page.getByText("Still here.", { exact: true }).waitFor()
    if (shots) await page.screenshot({ path: join(shots, "imported.png") })
    // The model gets the whole conversation, with a result for every step.
    const sent = asked.at(-1).filter(({ role }) => role !== "system")
    assert.deepEqual(
      sent.map(({ role }) => role),
      ["user", "assistant", "tool", "assistant", "assistant", "tool", "user"]
    )
    assert.match(JSON.stringify(sent[0]), /is too tall/)
    assert.deepEqual(errors, [])

    // Again: nothing twice, and what was said since stays.
    assert.match(run("import", "--from", home), /over 0 agents\.\n2 were here/)
    assert.equal(list().length, 1)
    assert.equal(
      JSON.parse(run("project", "list", "--json")).projects.length,
      3
    )

    await page.getByRole("searchbox").fill("pomegranate")
    const match = page
      .getByRole("article")
      .filter({ hasText: "Which pomegranate color?" })
    await match.getByText("Archived", { exact: true }).waitFor()
    assert.equal(list().length, 1)
    if (shots)
      await page.screenshot({
        path: join(shots, "archive-search.png"),
        clip: { x: 0, y: 532, width: 304, height: 328 },
      })
    await match.getByRole("button", { name: "Restore and open" }).click()
    await page.getByText("Red.", { exact: true }).waitFor()
    assert.equal(list().length, 2)
    assert.equal(
      JSON.parse(run("agent", "search", "pomegranate", "--json")).hits[0]
        .archived,
      undefined
    )
    assert.deepEqual(errors, [])
    await ordered(["atlas", "gallery", "website"])
    const phone = await browser.newPage({ ...devices["iPhone 15"] })
    phone.setDefaultTimeout(8000)
    await phone.goto(run("login").match(/https?:\/\/\S+/)[0])
    await phone.locator("[data-coding-rail-open]:visible").first().tap()
    const button = (name) => phone.getByRole("button", { name, exact: true })
    await button("Reorder projects").tap()
    await button("Move website up").tap()
    await ordered(["atlas", "website", "gallery"])
    if (shots)
      await phone.screenshot({
        path: join(shots, "order-phone.png"),
        scale: "css",
      })
    await button("Done reordering").tap()
    await phone.close()
    const none = spawnSync(
      process.execPath,
      [cli, "import", "--from", root, "--dir", dir],
      { encoding: "utf8" }
    )
    assert.equal(none.status, 1)
    assert.match(none.stderr, /No Smith data/)
  } finally {
    await browser?.close()
    model.close()
    try {
      run("stop")
    } finally {
      endTerminals(root)
      rmSync(root, { recursive: true, force: true })
    }
  }
})
