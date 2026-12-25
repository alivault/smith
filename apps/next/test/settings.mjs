// Settings in a real, disposable installation: every page of the one dialog, the
// ways into it, its keyboard use and its phone layout. No account is connected.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { once } from "node:events"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { usageFixture } from "./usage-fixture.mjs"
import { endTerminals } from "./terminals.mjs"
import { chromium, webkit } from "playwright-core"

// A given package is tested as it is. Otherwise usage numbers are made up.
const packaged = process.env.SMITH_NEXT_TEST_CLI
const engine = process.env.SMITH_TEST_ENGINE === "webkit" ? webkit : chromium
const shots = process.env.SMITH_NEXT_SCREENSHOTS

// A model whose every answer is about 25k tokens long, and which counts them.
// It also says which requests asked for a summary, and nothing else.
const summaries = []
async function respond(req, res) {
  let body = ""
  for await (const chunk of req) body += chunk
  const { messages } = JSON.parse(body)
  const summary = /context summarization assistant/.test(
    JSON.stringify(messages[0])
  )
  if (summary) summaries.push(body.length)
  const last = messages.at(-1)
  const said = JSON.stringify(last)
  // Three subagents at the same moment, which take a while to answer.
  if (said.includes("Start three helpers") && last.role !== "tool") {
    res.writeHead(200, { "content-type": "text/event-stream" })
    const code = `const all = await Promise.allSettled(["a", "b", "c"].map((name) =>
      tools.pi__subagents__tools__spawn({ name, task: "Helper task", tools: ["read"] })));
      return all.map((one) => one.status === "fulfilled" ? "started" : String(one.reason?.message ?? one.reason))`
    const call = { name: "codemode", arguments: JSON.stringify({ code }) }
    for (const [delta, finish_reason] of [
      [
        {
          role: "assistant",
          tool_calls: [
            { index: 0, id: "c1", type: "function", function: call },
          ],
        },
        null,
      ],
      [{}, "tool_calls"],
    ])
      res.write(
        `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", model: "smith-test", choices: [{ index: 0, delta, finish_reason }] })}\n\n`
      )
    return res.end("data: [DONE]\n\n")
  }
  if (said.includes("Helper task"))
    await new Promise((r) => setTimeout(r, 2500))
  const helped =
    last.role === "tool"
      ? `Helpers: ${said.match(/started/g)?.length ?? 0} started, ${said.match(/the most allowed here/g)?.length ?? 0} refused.`
      : said.includes("Helper task")
        ? "Helper done."
        : said.includes("subagent")
          ? "Noted."
          : undefined
  const content =
    helped ??
    (summary
      ? "The person asked for long answers."
      : `Answer. ${"word ".repeat(20_000)}`)
  const event = (delta, finish_reason = null, usage) =>
    res.write(
      `data: ${JSON.stringify({
        id: "x",
        object: "chat.completion.chunk",
        model: "smith-test",
        choices: [{ index: 0, delta, finish_reason }],
        ...(usage ? { usage } : {}),
      })}\n\n`
    )
  res.writeHead(200, { "content-type": "text/event-stream" })
  event({ role: "assistant", content })
  const prompt_tokens = Math.round(JSON.stringify(messages).length / 4)
  event({}, "stop", {
    prompt_tokens,
    completion_tokens: 25_000,
    total_tokens: prompt_tokens + 25_000,
  })
  res.end("data: [DONE]\n\n")
}

test("one Settings dialog", { timeout: 240000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "smith-next-ui-"))
  const cli = packaged ?? usageFixture(root)
  const dir = join(root, "data")
  const project = join(root, "gallery")
  mkdirSync(project)
  if (shots) mkdirSync(shots, { recursive: true })
  const run = (...args) =>
    execFileSync(process.execPath, [cli, ...args, "--dir", dir], {
      encoding: "utf8",
      timeout: 45000,
    })
  const model = createServer(respond).listen(0, "127.0.0.1")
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
            models: [
              { id: "smith-test", name: "Claude Example 5.5", reasoning: true },
            ],
          },
        },
      })
    )
    const link = run("restart", "--port", "0").match(/https?:\/\/\S+/)?.[0]
    assert.ok(link)
    browser = await engine.launch(
      engine === chromium && !process.env.CHROMIUM_BIN
        ? { channel: "chrome" }
        : {}
    )
    const page = await browser.newPage({
      viewport: { width: 1380, height: 860 },
      reducedMotion: "reduce",
      colorScheme: process.env.SMITH_DARK ? "dark" : "light",
    })
    page.setDefaultTimeout(9000)
    const errors = []
    page.on("pageerror", (e) => errors.push(e.message))
    page.on("console", (m) => {
      // In WebKit a screenshot, and typing in the host's message box, add a style
      // that the page's policy refuses. Nothing of ours does.
      if (
        m.type() === "error" &&
        !(engine === webkit && /apply a stylesheet/.test(m.text()))
      )
        errors.push(m.text())
    })
    const role = (type, name) => page.getByRole(type, { name, exact: true })
    const capture = async (name) => {
      await page.waitForTimeout(250)
      if (shots)
        await page.screenshot({
          path: join(shots, `${name}.png`),
        })
    }
    const dialog = page.locator("[data-smith-settings]")
    const body = page.locator("[data-smith-settings-page]")
    const nav = (key) => dialog.locator(`[data-smith-settings-nav="${key}"]`)
    const fits = async (name) =>
      assert.ok(
        await body.evaluate((el) =>
          [el, ...el.querySelectorAll("*")].every(
            (node) =>
              node.scrollWidth <= node.clientWidth + 1 ||
              getComputedStyle(node).overflowX !== "auto"
          )
        ),
        `${name} scrolls sideways`
      )
    await page.goto(link)
    const gear = role("button", "Settings")
    await gear.waitFor()

    await gear.click()
    await nav("models").waitFor()
    assert.equal(await nav("models").getAttribute("aria-current"), "page")
    const pages = await dialog
      .locator("[data-smith-settings-nav]")
      .evaluateAll((all) => all.map((el) => el.dataset.smithSettingsNav))
    for (const key of [
      "profile",
      "preferences",
      "notifications",
      "keys",
      "sign-ins",
      "models",
      "defaults",
      "instructions",
      "tools",
      "mcp",
      "machines",
      "network",
      "secrets",
      "backup",
      "access",
      "plugins",
    ])
      assert.ok(pages.includes(key), `No ${key} in ${pages}`)
    for (const key of pages) {
      await nav(key).click()
      await page.waitForFunction(
        (key) =>
          document
            .querySelector(`[data-smith-settings-nav="${key}"]`)
            ?.getAttribute("aria-current") === "page",
        key
      )
      await capture(`desktop-${key}`)
      await fits(key)
    }
    assert.deepEqual(errors, [])

    // A question that Settings asks is above Settings, where one can answer it.
    const elsewhere = await browser.newContext()
    const second = await elsewhere.newPage()
    await second.goto(run("login").match(/https?:\/\/\S+/)[0])
    await second.getByRole("button", { name: "Settings" }).first().waitFor()
    await nav("sign-ins").click()
    const others = body.getByText(/^Last used/)
    await others.waitFor()
    await body
      .getByRole("button", { name: /^Sign out / })
      .last()
      .click()
    const answer = page.locator("[data-things-confirm-go]")
    await answer.waitFor()
    await capture("desktop-question")
    await answer.click()
    await others.waitFor({ state: "detached" })
    await elsewhere.close()

    // Search finds pages by what is on them, and single items.
    const search = role("searchbox", "Search settings")
    await search.fill("ssh")
    await nav("machines").waitFor()
    assert.equal(await nav("models").count(), 0)
    await search.fill("subagents")
    await dialog.getByRole("link", { name: "Subagents", exact: true }).click()
    await page.locator('[data-smith-settings-page="item"]').waitFor()
    await capture("desktop-item")
    // The first Escape clears the search, the next one closes the dialog.
    await search.press("Escape")
    assert.equal(await search.inputValue(), "")
    assert.equal(await nav("tools").getAttribute("aria-current"), "page")
    await role("button", "Back to Tools").click()
    await dialog.locator("[data-smith-settings-items=tools]").waitFor()
    await search.fill("no such setting")
    await dialog.getByText(/No settings match/).waitFor()
    await search.fill("")

    // Compaction: a level that makes no sense is refused in words.
    const level = dialog.locator("[data-smith-compact-at]")
    const pick = async (name) => {
      await level.click()
      await page.getByRole("option", { name, exact: true }).click()
    }
    const saved = async (text) =>
      assert.ok(
        await level
          .filter({ hasText: text })
          .waitFor()
          .then(() => true)
      )
    await search.fill("compact")
    await nav("defaults").click()
    await search.fill("")
    await saved("Near the model's limit")
    await pick("200K tokens")
    await saved("200K tokens")
    await pick("Custom…")
    const tokens = dialog.locator("[data-smith-compact-tokens]")
    assert.equal(await tokens.inputValue(), "200K")
    for (const [text, words] of [
      ["soon", /such as 200K/],
      ["5k", /at least 40K/],
    ]) {
      await tokens.fill(text)
      await tokens.press("Enter")
      await dialog.getByText(words).waitFor()
    }
    await capture("desktop-compaction-custom")
    await tokens.fill("45,000")
    await tokens.press("Enter")
    await saved("45K tokens")
    const automatic = dialog.locator("[data-smith-compact-switch]")
    await automatic.click()
    await level.waitFor({ state: "hidden" })
    await automatic.click()
    await saved("45K tokens")
    await capture("desktop-compaction")
    await pick("Near the model's limit")
    await saved("Near the model's limit")

    // A dropdown in a dialog takes Escape for itself.
    await nav("preferences").click()
    const theme = dialog.getByRole("combobox", { name: /^Theme/ })
    await theme.click()
    await page.getByRole("option", { name: "Dark" }).waitFor()
    await capture("desktop-select")
    await page.keyboard.press("Escape")
    await page
      .getByRole("option", { name: "Dark" })
      .waitFor({ state: "hidden" })
    assert.ok(await dialog.isVisible())
    await theme.click()
    await page.getByRole("option", { name: "Dark" }).click()
    await page.waitForFunction(() =>
      getComputedStyle(document.documentElement).colorScheme.includes("dark")
    )
    await capture("dark-preferences")
    await nav("access").click()
    await capture("dark-access")
    await nav("preferences").click()
    await theme.click()
    await page.getByRole("option", { name: "System" }).click()

    // Adding opens a dialog over this one. Escape closes only the upper one.
    await nav("models").click()
    await role("button", "Add provider").click()
    const upper = page.locator("[data-sheet-frame]")
    await upper.waitFor()
    await capture("desktop-add")
    await page.keyboard.press("Escape")
    await upper.waitFor({ state: "hidden" })
    assert.ok(await dialog.isVisible())
    await nav("machines").click()
    await dialog.getByRole("link", { name: /This device/ }).click()
    await capture("desktop-machine")
    // Reloading keeps the page, and Back leaves the dialog in one step.
    await page.reload()
    await page.locator('[data-smith-settings-page="item"]').waitFor()
    await page.keyboard.press("Escape")
    await dialog.waitFor({ state: "hidden" })
    assert.ok(!page.url().includes("modal="))

    // Crossing the phone width replaces the dialog with a sheet and back. The
    // page behind it must not take the focus meanwhile.
    await gear.click()
    for (const width of [390, 1380]) {
      await page.setViewportSize({ width, height: 860 })
      await page.waitForTimeout(450)
      assert.ok(
        await dialog.evaluate((el) => el.contains(document.activeElement))
      )
    }
    await page.keyboard.press("Escape")
    await dialog.waitFor({ state: "hidden" })

    // A host settings address opens the same dialog, over the last screen.
    await role("button", "Add project").click()
    await role("button", "Choose").click()
    await role("option", "Browse…").click()
    await role("combobox", "Search…").fill(project + "/")
    await page.getByRole("option", { name: /^Use / }).click()
    await capture("new-project")
    await role("button", "Create").click()
    await role("link", "New agent in Project").waitFor()
    const row = page.locator('[data-coding-item-of="place"]').first()
    await row.click({ button: "right" })
    await page.getByRole("menuitem", { name: "Settings" }).click()
    await dialog.waitFor()
    await body.waitFor()
    assert.equal(await nav("general").getAttribute("aria-current"), "page")
    await capture("project-general")
    const scope = dialog.locator("[data-smith-settings-scope]")
    for (const key of ["models", "tools", "defaults", "machines", "access"]) {
      await nav(key).click()
      await capture(`project-${key}`)
      await fits(key)
    }
    await nav("general").click()
    const name = dialog.locator("[data-smith-settings-name]")
    await name.fill("Project gallery")
    await role("button", "Save").click()
    // The page under a modal dialog is hidden from roles, not from view.
    await row.filter({ hasText: "Project gallery" }).waitFor()
    if (await scope.count()) {
      await scope.click()
      await capture("project-scope")
      await page.getByRole("option", { name: /^Global/ }).click()
      await nav("backup").waitFor()
    }
    await page.keyboard.press("Escape")
    await dialog.waitFor({ state: "hidden" })
    const id = (await row.locator("a").first().getAttribute("href")).match(
      /\/w\/([^/?]+)/
    )[1]
    const before = page.url()
    await page.goto(`${new URL(before).origin}/at/w/${id}/settings`)
    await dialog.waitFor()
    assert.equal(await nav("general").getAttribute("aria-current"), "page")
    await role("button", "Close").click()
    await dialog.waitFor({ state: "hidden" })
    await gear.click()
    await nav("models").waitFor()
    await page.keyboard.press("Escape")
    await dialog.waitFor({ state: "hidden" })
    assert.ok(await gear.evaluate((el) => el === document.activeElement))

    // An agent at work follows a new level from its next message on.
    const mark = page.locator("[data-smith-context-mark]:visible")
    const at = async () =>
      Math.round(
        parseFloat(await mark.evaluate((el) => el.style.insetInlineStart))
      )
    await page.goto(new URL(page.url()).origin)
    await role("link", "New agent in Project gallery").click()
    const message = role("textbox", "Message")
    const say = async (text, count) => {
      await message.fill(text)
      await message.press("Enter")
      await page.waitForFunction(
        (n) =>
          document.querySelectorAll("[data-smith-context-mark]").length &&
          [...document.querySelectorAll("p")].filter((p) =>
            p.textContent.startsWith("Answer. word")
          ).length >= n,
        count
      )
      await role("button", "Stop").waitFor({ state: "hidden" })
    }
    await say("First long answer", 1)
    await say("Second long answer", 2)
    assert.equal(summaries.length, 0, "Compacted far below the model's limit")
    assert.equal(await at(), 87)
    await gear.click()
    await nav("defaults").click()
    await pick("Custom…")
    await tokens.fill("45k")
    await role("button", "Save").click()
    await saved("45K tokens")
    await page.keyboard.press("Escape")
    await dialog.waitFor({ state: "hidden" })
    await page.waitForFunction(
      () =>
        parseFloat(
          document.querySelector("[data-smith-context-mark]")?.style
            .insetInlineStart
        ) < 40
    )
    assert.equal(await at(), 35)
    await message.fill("Third long answer")
    await message.press("Enter")
    await page.getByText("Context compacted").first().waitFor()
    assert.ok(summaries.length > 0)
    await page.locator("[data-smith-figures]:visible").click()
    const details = page.locator("[data-smith-figures-detail]")
    await details.getByText("Compacts at 45K").waitFor()
    assert.match(await details.innerText(), /Compacts at 45K/)
    await capture("compacted")
    await page.keyboard.press("Escape")
    // How much of a subscription is used, beside the context meter.
    if (!packaged) {
      const usage = page.locator("[data-smith-figures]:visible")
      await usage.waitFor()
      assert.match(
        await usage.getAttribute("aria-label"),
        /5h 32% used, Week 71% used, Example Large week 18% used/
      )
      assert.match(
        await usage.innerText(),
        /Context\s*41%\s*5h\s*32%\s*Week\s*71%/
      )
      await usage.click()
      const limits = page.locator("[data-smith-figures-detail]")
      await limits.getByText("resets in 2h 35m").waitFor()
      await capture("usage")
      await page.keyboard.press("Escape")
      await limits.waitFor({ state: "hidden" })
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 760 })
        await usage.waitFor()
        await capture(`usage-${width}`)
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth
          )
        )
        assert.ok((await usage.locator("svg").boundingBox()).width >= 26)
        const field = page.locator("[data-composer-field]:visible")
        const send = await field.locator("[data-composer-send]").boundingBox()
        const text = await field.locator("[data-message]").boundingBox()
        assert.ok(text.y + text.height <= send.y, "The text needs its own row")
        const row = await page
          .locator("[data-smith-composer-footer]:visible")
          .boundingBox()
        assert.ok(row.height < 48, "The row below the field wraps")
      }
      await usage.click()
      await limits.waitFor()
      await capture("usage-detail-320")
      await page.keyboard.press("Escape")
      await page.setViewportSize({ width: 1380, height: 860 })
    }
    // One row while a draft is short, and no jumping back while it is edited.
    const field = page.locator("[data-composer-field]:visible")
    const one = () => field.evaluate((el) => el.hasAttribute("data-smith-row"))
    assert.ok(await one())
    await capture("composer")
    await message.fill("Short")
    assert.ok(await one())
    await message.fill("A longer thought that needs more room. ".repeat(6))
    await page.waitForFunction(
      () => !document.querySelector("[data-composer-field][data-smith-row]")
    )
    await capture("composer-long")
    await message.fill("Short")
    assert.ok(!(await one()))
    await message.fill("")
    await page.waitForFunction(() =>
      document.querySelector("[data-composer-field][data-smith-row]")
    )
    if (!packaged) {
      await gear.click()
      await nav("models").click()
      const usage = dialog.locator("[data-smith-usage-settings]")
      const link = usage.getByRole("link", { name: "Open its usage page" })
      assert.equal(
        await link.getAttribute("href"),
        "https://chatgpt.com/settings/usage"
      )
      await capture("desktop-usage")
      await page.keyboard.press("Escape")
      await dialog.waitFor({ state: "hidden" })
    }
    // One agent can have its own.
    await page
      .locator('[data-coding-rail] [data-coding-item-of="session"]')
      .first()
      .click({ button: "right" })
    await page.getByRole("menuitem", { name: "Settings" }).click()
    await nav("defaults").click()
    const own = dialog
      .locator("[data-smith-settings-inline]")
      .filter({ hasText: "Compact automatically" })
    await own.getByText("From Global", { exact: true }).waitFor()
    await capture("agent-compaction")
    await own.getByRole("button", { name: "Change here" }).click()
    const sheet = page.locator("[data-sheet-frame]")
    await sheet.locator("[data-smith-compact-at]").waitFor()
    await capture("agent-compaction-change")
    await sheet.locator("[data-smith-compact-at]").click()
    await page.getByRole("option", { name: "100K tokens" }).click()
    await role("button", "Save").click()
    await own
      .getByText("From Global", { exact: true })
      .waitFor({ state: "hidden" })
    await page.keyboard.press("Escape")
    await dialog.waitFor({ state: "hidden" })
    await page.waitForFunction(
      () =>
        parseFloat(
          document.querySelector("[data-smith-context-mark]")?.style
            .insetInlineStart
        ) > 70
    )

    // A limit holds for subagents that start at the same moment.
    await gear.click()
    await nav("defaults").click()
    const helpers = dialog.locator("[data-smith-subagents]")
    assert.match(await helpers.innerText(), /6/)
    await helpers.click()
    await page.getByRole("option", { name: "2", exact: true }).click()
    await helpers.filter({ hasText: "2" }).waitFor()
    const files = dialog.locator("[data-smith-copy]")
    assert.equal(await files.inputValue(), ".env*")
    await files.fill("../secret")
    await files.press("Enter")
    await dialog.getByText(/is not a file name/).waitFor()
    await files.fill(".env*, local.json")
    await role("button", "Save").click()
    await role("button", "Save").waitFor({ state: "hidden" })
    await capture("desktop-limits")
    await fits("limits")
    await page.keyboard.press("Escape")
    await dialog.waitFor({ state: "hidden" })
    await page.goto(new URL(page.url()).origin)
    await role("link", "New agent in Project gallery").click()
    await message.fill("Start three helpers")
    await message.press("Enter")
    await page.getByText("Helpers: 2 started, 1 refused.").first().waitFor()
    await capture("helpers")

    // Memory is the device's, so it shows for Global only.
    await gear.click()
    await nav("machines").click()
    const memory = dialog.locator("[data-smith-memory]")
    await memory.getByText(/ of \d+ GB/).waitFor()
    assert.ok(await memory.locator('[data-smith-memory-part="agents"]').count())
    await memory.scrollIntoViewIfNeeded()
    await capture("desktop-memory")
    await page.keyboard.press("Escape")
    await dialog.waitFor({ state: "hidden" })

    // The chime plays only while Smith isn't in front, and once for all tabs.
    await gear.click()
    await nav("notifications").click()
    const sound = dialog.getByRole("switch", { name: "Sound" })
    assert.equal(await sound.getAttribute("aria-checked"), "true")
    await page.keyboard.press("Escape")
    await dialog.waitFor({ state: "hidden" })
    const notice = page.locator("[data-smith-turn-notice]")
    const away = (on) =>
      page.evaluate((on) => {
        document.hasFocus = () => !on
        window.tones ??= 0
        const { start } = OscillatorNode.prototype
        if (window.tones === 0 && !window.counted)
          OscillatorNode.prototype.start = function (...at) {
            window.tones++
            return start.apply(this, at)
          }
        window.counted = true
      }, on)
    const tones = () => page.evaluate(() => window.tones)
    const short = async (text, count) => {
      await message.fill(`A subagent note: ${text}`)
      await message.press("Enter")
      await page.waitForFunction(
        (n) =>
          [...document.querySelectorAll("p")].filter(
            (p) => p.textContent === "Noted."
          ).length >= n,
        count
      )
    }
    await page.waitForTimeout(3500)
    await notice
      .getByRole("button", { name: "Dismiss notification" })
      .click({ timeout: 500 })
      .catch(() => undefined)
    const noted = await page.getByText("Noted.", { exact: true }).count()
    await away(false)
    await short("in front", noted + 1)
    await page.waitForTimeout(700)
    assert.equal(await tones(), 0, "A chime for what is on the screen")
    assert.equal(await notice.count(), 0, "A notice for what is on the screen")
    await away(true)
    await short("elsewhere", noted + 2)
    await page.waitForFunction(() => window.tones > 0)
    assert.equal(await tones(), 2)
    await notice.waitFor()
    await away(false)

    // A phone starts at the list and goes back to it.
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: width === 320 ? 690 : 844 })
      await page.locator("[data-coding-rail-open]:visible").first().click()
      await role("button", "Settings").click()
      await nav("models").waitFor()
      await capture(`phone-${width}`)
      for (const key of width === 390
        ? pages
        : ["notifications", "access", "machines", "keys"]) {
        await nav(key).click()
        await body.waitFor()
        await capture(`phone-${width}-${key}`)
        await fits(key)
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth
          )
        )
        await role("button", "All settings").click()
        await nav(key).waitFor()
      }
      await nav("tools").click()
      await dialog.getByRole("link", { name: "Subagents", exact: true }).click()
      await role("button", "Back to Tools").click()
      await role("button", "Close").click()
      await dialog.waitFor({ state: "hidden" })
    }
    assert.deepEqual(errors, [])
  } finally {
    model.close()
    model.closeAllConnections()
    await browser?.close()
    try {
      run("stop")
    } finally {
      endTerminals(root)
      rmSync(root, { recursive: true, force: true })
    }
  }
})
