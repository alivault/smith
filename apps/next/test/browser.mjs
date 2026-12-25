import { DatabaseSync } from "node:sqlite"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import assert from "node:assert/strict"
import { promisify } from "node:util"
import { execFile, execFileSync } from "node:child_process"
import { once } from "node:events"
import {
  existsSync,
  readFileSync,
  readdirSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { endTerminals } from "./terminals.mjs"
import { fileURLToPath } from "node:url"
import { githubFixture, githubReview } from "./github-fixture.mjs"
import { chromium, webkit } from "playwright-core"

// Extra front-end coverage uses Playwright’s local WebKit build. The
// agent's own isolated browser is always Chrome, independent of this client.
const engine = process.env.SMITH_TEST_ENGINE === "webkit" ? webkit : chromium

const animations = engine === webkit ? "allow" : "disabled"
const review = engine === chromium && process.env.SMITH_NEXT_REVIEW === "1"
// What draws a field over text or runs Git is checked in both engines.
const both = review || engine === webkit
const scheme = process.env.SMITH_DARK ? "dark" : "light"
const launch = () =>
  engine === chromium
    ? chromium.launch(
        process.env.CHROMIUM_BIN
          ? { executablePath: process.env.CHROMIUM_BIN }
          : { channel: "chrome" }
      )
    : engine.launch()
const defaultCli =
  process.env.SMITH_NEXT_TEST_CLI ??
  fileURLToPath(new URL("../bin/smith.mjs", import.meta.url))

// Use real Roam workers, session storage and UI. Only the model and preview site are fixtures.
const notifications = []
const manualClicks = []
async function respond(req, res) {
  let body = ""
  for await (const chunk of req) body += chunk
  if (req.url === "/manual-click") {
    manualClicks.push(body)
    return res.end()
  }
  if (req.url === "/phone") {
    notifications.push(body)
    res.writeHead(200)
    return res.end()
  }
  if (req.url === "/" || req.url === "/manual") {
    res.writeHead(200, { "Content-Type": "text/html" })
    return res.end(readFileSync(new URL("./preview.html", import.meta.url)))
  }
  if (req.url !== "/v1/chat/completions") return res.writeHead(404).end()
  res.writeHead(200, { "Content-Type": "text/event-stream" })
  function event(delta, finish_reason = null) {
    const chunk = {
      object: "chat.completion.chunk",
      id: "local",
      created: Math.floor(Date.now() / 1000),
      model: "smith-test",
      choices: [{ index: 0, delta, finish_reason }],
    }
    res.write(`data: ${JSON.stringify(chunk)}\n\n`)
  }
  const { messages, tools } = JSON.parse(body)
  const latest = messages.filter((m) => m.role === "user").at(-1)
  const cliMessage = JSON.stringify(latest ?? "")
  function invoke(name, args) {
    event({
      role: "assistant",
      tool_calls: [
        {
          index: 0,
          id: "call_action",
          type: "function",
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
    })
    event({}, "tool_calls")
    res.end("data: [DONE]\n\n")
  }
  if (cliMessage.includes("Write one Git commit subject")) {
    const good =
      cliMessage.includes("+Changed content") &&
      !cliMessage.includes("notes.md")
    event({
      role: "assistant",
      content: good ? '"Change the example"' : "Wrong changes",
    })
    event({}, "stop")
    return res.end("data: [DONE]\n\n")
  }
  if (
    cliMessage.includes("Synthetic reminder fired") ||
    (JSON.stringify(messages.at(-1)).includes("Synthetic reminder fired") &&
      messages.at(-1)?.role !== "tool")
  ) {
    event({ role: "assistant", content: "Timer complete." })
    event({}, "stop")
    return res.end("data: [DONE]\n\n")
  }
  if (cliMessage.includes("CLI smoke reminder")) {
    if (messages.at(-1)?.role !== "tool")
      return invoke("schedule", {
        in: cliMessage.includes("cancel") ? "2m" : "4s",
        label: "Check layout",
        message: "Synthetic reminder fired",
      })
    event({
      role: "assistant",
      content: JSON.stringify(messages.at(-1)).includes("scheduled for")
        ? "Timer set."
        : "Timer not created.",
    })
    event({}, "stop")
    return res.end("data: [DONE]\n\n")
  }
  if (cliMessage.includes("CLI smoke delegation")) {
    if (messages.at(-1)?.role !== "tool")
      return invoke("codemode", {
        code: `return await tools.pi__subagents__tools__spawn({name:'Sidecar',task:'CLI smoke child reply',tools:['read'],wait:true})`,
      })
    event({
      role: "assistant",
      content: JSON.stringify(messages.at(-1)).includes("Started from CLI.")
        ? "Child answered."
        : "No child result.",
    })
    event({}, "stop")
    return res.end("data: [DONE]\n\n")
  }
  if (cliMessage.includes("CLI smoke kept")) {
    if (messages.at(-1)?.role !== "tool")
      return invoke("job_start", {
        kept: true,
        name: "local fixture",
        command:
          "echo started >> kept-count; for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do test -e kept-release && break; sleep 1; done; printf done > kept-result",
        timeout: 30,
      })
    event({
      role: "assistant",
      content: JSON.stringify(messages.at(-1)).includes("queued")
        ? "Kept queued."
        : "Kept refused.",
    })
    event({}, "stop")
    return res.end("data: [DONE]\n\n")
  }
  if (
    cliMessage.includes("CLI smoke job") &&
    !messages.some((m) => m.role === "tool")
  ) {
    return invoke("job_start", {
      name: "local fixture",
      command: "printf done > job-result; echo Build complete",
    })
  }
  if (
    cliMessage.includes("Background job") &&
    cliMessage.includes("local fixture")
  ) {
    event({
      role: "assistant",
      content: cliMessage.includes("exited (0)")
        ? "Job completed."
        : "Job failed.",
    })
    event({}, "stop")
    return res.end("data: [DONE]\n\n")
  }
  if (cliMessage.includes("CLI smoke builder")) {
    if (messages.at(-1)?.role !== "tool")
      return invoke("bash", { command: "printf builder-ok" })
    event({
      role: "assistant",
      content: JSON.stringify(messages.at(-1)).includes("builder-ok")
        ? "Builder OK."
        : "Builder failed.",
    })
    event({}, "stop")
    return res.end("data: [DONE]\n\n")
  }
  if (cliMessage.includes("CLI smoke create checkout")) {
    if (messages.at(-1)?.role !== "tool")
      return invoke("worktree_create", { name: "isolated" })
    event({
      role: "assistant",
      content: JSON.stringify(messages.at(-1)).includes("smith/isolated-")
        ? "Checkout OK."
        : "Checkout failed.",
    })
    event({}, "stop")
    return res.end("data: [DONE]\n\n")
  }
  if (cliMessage.includes("CLI smoke live browser")) {
    const closing = cliMessage.includes("close now")
    if (messages.at(-1)?.role !== "tool")
      return invoke(
        "browser",
        closing
          ? { action: "close" }
          : {
              action: "open",
              url: `http://127.0.0.1:${req.socket.localPort}/manual`,
            }
      )
    event({
      role: "assistant",
      content: closing ? "Closed browser." : "Ready to view.",
    })
    event({}, "stop")
    return res.end("data: [DONE]\n\n")
  }
  if (cliMessage.includes("CLI smoke browser")) {
    const previous = messages.filter((m) => m.role === "tool")
    if (!previous.length)
      return invoke("browser", {
        action: "open",
        url: `http://127.0.0.1:${req.socket.localPort}/`,
      })
    if (
      previous.length === 1 &&
      JSON.stringify(previous).includes("Local preview")
    )
      return invoke("browser", { action: "close" })
    event({
      role: "assistant",
      content: JSON.stringify(previous).includes("Closed this browser")
        ? "Browser OK."
        : "Browser failed.",
    })
    event({}, "stop")
    return res.end("data: [DONE]\n\n")
  }
  if (cliMessage.includes("CLI smoke sandbox")) {
    if (messages.at(-1)?.role !== "tool")
      return invoke("smith_sandbox_bash", { command: "cat example.txt" })
    event({
      role: "assistant",
      content: JSON.stringify(messages.at(-1)).includes("Example content")
        ? "Sandbox OK."
        : "Sandbox unavailable.",
    })
    event({}, "stop")
    return res.end("data: [DONE]\n\n")
  }
  if (cliMessage.includes("CLI smoke restricted")) {
    const result = messages.filter((m) => m.role === "tool").at(-1)
    if (!result) return invoke("bash", { command: "printf not-sandboxed" })
    event({
      role: "assistant",
      content: JSON.stringify(result).includes("Smith profile denied")
        ? "Restricted."
        : "Not restricted.",
    })
    event({}, "stop")
    return res.end("data: [DONE]\n\n")
  }
  if (cliMessage.includes("CLI smoke")) {
    event({
      role: "assistant",
      content: cliMessage.includes("follow-up")
        ? "Follow-up received."
        : "Started from CLI.",
    })
    event({}, "stop")
    return res.end("data: [DONE]\n\n")
  }
  const name = tools.find((t) => t.function.name.endsWith("todo"))?.function
    .name
  if (name && !messages.some((m) => m.role === "tool")) {
    event({
      role: "assistant",
      tool_calls: [
        {
          index: 0,
          id: "call_first",
          type: "function",
          function: {
            name,
            arguments: JSON.stringify({ op: "add", text: "Check splits" }),
          },
        },
      ],
    })
    event({}, "tool_calls")
    return res.end("data: [DONE]\n\n")
  }
  const ask = tools.find((t) => t.function.name.endsWith("ask_user"))?.function
    .name
  const answers = messages.filter((m) => m.role === "tool")
  if (ask && answers.length === 1) {
    event({
      role: "assistant",
      tool_calls: [
        {
          index: 0,
          id: "call_second",
          type: "function",
          function: {
            name: ask,
            arguments: JSON.stringify({
              question: "Which layout?",
              kind: "choice",
              options: ["Grid", "List"],
            }),
          },
        },
      ],
    })
    event({}, "tool_calls")
    return res.end("data: [DONE]\n\n")
  }
  const answered = JSON.stringify(answers.at(-1)).includes("Grid")
  event({
    role: "assistant",
    content: !answered
      ? "Missing tool answer"
      : cliMessage.includes("responsive project gallery")
        ? "Smith Next test reply.\n\n**Grid layout** keeps the cards aligned. Use `minmax()` to give each project enough room without adding a breakpoint for every screen.\n\n- On a phone, stack cards in a single column.\n- In a wider pane, let the grid add columns as space allows."
        : "Smith Next test reply.",
  })
  event({}, "stop")
  res.end("data: [DONE]\n\n")
}

test(
  "fresh install, send a turn, split, tab, reload and switch to mobile",
  { timeout: review ? 260000 : 160000 },
  async () => {
    const root = mkdtempSync(join(tmpdir(), "smith-next-ui-"))
    const github = review && process.env.SMITH_NEXT_GITHUB_FIXTURE === "1"
    const cli = github ? githubFixture(root) : defaultCli
    const dir = join(root, "data")
    const project = join(root, "project")
    mkdirSync(project)
    writeFileSync(
      join(root, "gitconfig"),
      "[user]\n name = Example\n email = test@example.invalid\n"
    )
    const git = (...args) =>
      execFileSync(
        "git",
        [
          "-c",
          "core.hooksPath=/dev/null",
          "-c",
          "commit.gpgSign=false",
          ...args,
        ],
        { cwd: project }
      )
    git("init", "-q")
    writeFileSync(join(project, "example.txt"), "Example content")
    // Private, so a worktree only has it when it is copied there.
    writeFileSync(join(project, ".git/info/exclude"), ".env*\n")
    writeFileSync(join(project, ".env.local"), "FIXTURE=copied")
    git("add", "example.txt")
    git(
      "-c",
      "user.name=Example",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-qm",
      "Initial Smith fixture"
    )
    const run = (...args) =>
      execFileSync(process.execPath, [cli, ...args, "--dir", dir], {
        encoding: "utf8",
        timeout: 35000,
        env: {
          ...process.env,
          ZDOTDIR: root,
          HISTFILE: "/dev/null",
          // Never the name, signing key or sign-in of whoever runs this.
          GIT_CONFIG_GLOBAL: join(root, "gitconfig"),
          GIT_CONFIG_NOSYSTEM: "1",
        },
      })
    const model = createServer(respond).listen(0, "127.0.0.1")
    await once(model, "listening")
    const origin = `http://127.0.0.1:${model.address().port}`
    let browser
    try {
      // Seed defaults using the CLI, then supply a private provider just for this test.
      const first = run("start", "--port", "0").match(/https?:\/\/\S+/)?.[0]
      assert.ok(first)
      browser = await launch()
      const onboarding = await browser.newPage()
      const startupErrors = []
      onboarding.on("pageerror", (e) =>
        startupErrors.push(
          e.name +
            ": " +
            e.message.replace(/https?:\/\/\S+/g, "[url]").slice(0, 240)
        )
      )
      await onboarding.goto(first)
      await onboarding
        .locator('[data-sessions-first-login="owner"]')
        .getByText("Add a model provider", { exact: true })
        .waitFor({ timeout: 12000 })
        .catch(async (error) => {
          if (startupErrors.length) console.warn(startupErrors)
          if (process.env.SMITH_NEXT_SCREENSHOTS) {
            mkdirSync(process.env.SMITH_NEXT_SCREENSHOTS, { recursive: true })
            await onboarding.evaluate(async () => {
              await document.fonts.ready
              await new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(resolve))
              )
            })
            await onboarding.screenshot({
              path: join(
                process.env.SMITH_NEXT_SCREENSHOTS,
                "onboarding-failure.png"
              ),
            })
          }
          throw error
        })
      if (process.env.SMITH_NEXT_SCREENSHOTS) {
        mkdirSync(process.env.SMITH_NEXT_SCREENSHOTS, { recursive: true })
        for (const width of [1280, 390]) {
          await onboarding.setViewportSize({ width, height: 844 })
          await onboarding.evaluate(async () => {
            await document.fonts.ready
            await new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve))
            )
          })
          await onboarding.screenshot({
            animations,
            path: join(
              process.env.SMITH_NEXT_SCREENSHOTS,
              `provider-${width}.png`
            ),
          })
        }
      }
      if (review) {
        await onboarding.locator("[data-sessions-sign-in]").click()
        await onboarding
          .getByText(/Anthropic/)
          .first()
          .waitFor()
        if (process.env.SMITH_NEXT_SCREENSHOTS)
          await onboarding.screenshot({
            animations,
            path: join(process.env.SMITH_NEXT_SCREENSHOTS, "provider-list.png"),
          })
      }
      await onboarding.close()
      await browser.close()
      writeFileSync(
        join(dir, "models.json"),
        JSON.stringify({
          providers: {
            smoke: {
              baseUrl: origin + "/v1",
              api: "openai-completions",
              apiKey: "smoke",
              models: [{ id: "smith-test" }],
            },
          },
        })
      )
      writeFileSync(
        join(dir, "smith-notifications.json"),
        JSON.stringify({ ntfy: origin + "/phone" })
      )
      writeFileSync(
        join(dir, "smith-profiles.json"),
        JSON.stringify({
          version: 1,
          presets: [
            {
              name: "restricted-builder",
              base: "builder",
              denyCommands: ["printf not-sandboxed"],
            },
          ],
        }),
        { mode: 0o600 }
      )
      writeFileSync(join(dir, "smith-research.json"), '["docs.example.org"]', {
        mode: 0o600,
      })
      const link = run("restart", "--port", "0").match(/https?:\/\/\S+/)?.[0]
      assert.ok(link, "Missing initial login link")
      browser = await launch()
      const page = await browser.newPage({
        reducedMotion: engine === webkit ? "reduce" : "no-preference",
        viewport: { width: 1380, height: 860 },
      })
      const errors = []
      // This test restarts the server under an open page. WebKit reports the
      // host's own tries to reach it meanwhile as errors of the page.
      let restarted = false
      page.on("pageerror", (e) => {
        const offline =
          /\/(_chord\/web\/base|_pi-roam\/signed-in) due to access control checks\.$/
        if (restarted && offline.test(e.message)) return
        errors.push(e.message)
      })
      page.setDefaultTimeout(12000)
      const role = (type, name) => page.getByRole(type, { name, exact: true })
      const capture = async (name) => {
        if (!process.env.SMITH_NEXT_SCREENSHOTS) return
        await page.screenshot({
          animations,
          path: join(process.env.SMITH_NEXT_SCREENSHOTS, name + ".png"),
        })
      }
      async function size(width, height = width < 500 ? 844 : 860) {
        await page.setViewportSize({ width, height })
        await page.evaluate(async () => {
          await document.fonts.ready
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve))
          )
        })
      }
      const show = async (name) => {
        const opened = role("tab", name)
        if (await opened.count()) return opened.first().click()
        const item = role("menuitem", name)
        await role("button", "Add a view").first().click()
        // Just after a server restart the tabs can still be drawn anew, which
        // closes a menu opened on them. Open it once more then.
        await item.waitFor({ timeout: 3000 }).catch(async () => {
          await role("button", "Add a view").first().click()
        })
        await item.click()
        await role("tab", name).waitFor()
      }
      // Signed out runs before the plugin host exists: verify it independently.
      const home = new URL(link).origin
      await page.setViewportSize({ width: 390, height: 844 })
      const sw = await page.request.get(home + "/sw.js")
      assert.equal(sw.status(), 200)
      assert.match(await sw.text(), /showNotification/)
      await page.goto(home)
      await page.getByText("Sign in to Smith", { exact: true }).waitFor()
      assert.equal(await page.title(), "Smith")
      assert.match(
        await page.locator("body").innerText(),
        /Sign in another device/
      )
      assert.equal(
        await page
          .locator("meta[name=apple-mobile-web-app-title]")
          .getAttribute("content"),
        "Smith"
      )
      assert.deepEqual(
        await page.locator(".pi-roam-signed-out code").allTextContents(),
        ["smith-next login", "pnpm next login"]
      )
      const manifestUrl = await page
        .locator("link[rel=manifest]")
        .getAttribute("href")
      const manifest = await (
        await page.request.get(new URL(manifestUrl, home).href)
      ).json()
      assert.equal(manifest.name, "Smith")
      assert.equal(manifest.short_name, "Smith")
      for (const path of [
        "/icons/apple-touch-icon.png",
        "/icons/favicon.svg",
        ...manifest.icons.map((icon) => icon.src),
      ]) {
        const icon = await page.request.get(new URL(path, home).href)
        assert.equal(icon.status(), 200, path)
        assert.deepEqual(
          await icon.body(),
          readFileSync(
            new URL("../lib/branding/" + path.split("/").pop(), import.meta.url)
          ),
          path
        )
      }
      if (process.env.SMITH_NEXT_SCREENSHOTS) {
        mkdirSync(process.env.SMITH_NEXT_SCREENSHOTS, { recursive: true })
        await page.screenshot({
          animations,
          path: join(process.env.SMITH_NEXT_SCREENSHOTS, "login.png"),
        })
      }
      if (review) {
        await page.emulateMedia({ colorScheme: "dark" })
        await size(320, 650)
        await capture("login-dark")
        await page.emulateMedia({ colorScheme: scheme })
      }
      await page.setViewportSize({ width: 1380, height: 860 })
      await page.goto(link)
      await page
        .getByRole("combobox", { name: "Model" })
        .filter({ hasText: "smith-test" })
        .waitFor()
      await page.waitForFunction(() => document.title === "Smith")
      async function sidebarToggle(collapsed) {
        const btn = role(
          "button",
          collapsed ? "Expand sidebar" : "Collapse sidebar"
        )
        await btn.waitFor()
        const box = await btn.boundingBox()
        assert.ok(
          box &&
            // Folded, at the top left. Open, across from Smith's name.
            (collapsed ? box.x < 18 : box.x > 200 && box.x < 304) &&
            box.y < 22 &&
            box.width >= 28 &&
            box.height >= 28,
          JSON.stringify(box)
        )
        return btn
      }
      const collapse = await sidebarToggle(false)
      await collapse.click()
      const expand = await sidebarToggle(true)
      await capture("collapsed")
      await expand.focus()
      await page.keyboard.press("Enter")
      await sidebarToggle(false)
      await page.waitForFunction(
        () =>
          document.activeElement?.getAttribute("aria-label") ===
          "Collapse sidebar"
      )
      await page.keyboard.press("Escape")
      await page.mouse.move(500, 350)

      if (process.env.SMITH_NEXT_SCREENSHOTS)
        await page.screenshot({
          animations,
          path: join(process.env.SMITH_NEXT_SCREENSHOTS, "start.png"),
        })
      await page.keyboard.press(
        process.platform === "darwin" ? "Meta+k" : "Control+k"
      )
      await page.locator("[data-command-menu]:visible").waitFor()
      await page.keyboard.press("ArrowDown")
      await capture("palette")
      await page.keyboard.type("Smith keyboard shortcuts")
      await page
        .getByText("Smith keyboard shortcuts", { exact: true })
        .first()
        .click()
      await page
        .getByText("All keyboard shortcuts…", { exact: true })
        .first()
        .waitFor()
      await capture("shortcuts")
      await page.keyboard.press("Escape")
      await page
        .locator("[data-smith-settings]:visible, [data-command-menu]:visible")
        .first()
        .waitFor({ state: "hidden" })
      await page.keyboard.press(
        process.platform === "darwin" ? "Meta+k" : "Control+k"
      )
      await page.keyboard.type("Machines")
      await page.getByText("Machines…", { exact: true }).first().click()
      await page.locator("[data-smith-machines]").waitFor()
      await capture("machines")
      if (review) {
        await size(320, 690)
        await capture("machines-320")
        await size(1380)
      }
      await page.keyboard.press("Escape")
      await page
        .locator("[data-smith-settings]:visible, [data-command-menu]:visible")
        .first()
        .waitFor({ state: "hidden" })
      await page.keyboard.press(
        process.platform === "darwin" ? "Meta+k" : "Control+k"
      )
      // Observe rather than stub Web Push. Opening settings must neither
      // request permission nor query subscriptions before permission exists.
      const reads = await page.evaluate(() => {
        if (
          !("PushManager" in window) ||
          !("Notification" in window) ||
          Notification.permission !== "default"
        )
          return false
        window.pushReads = 0
        const request = Notification.requestPermission
        Notification.requestPermission = function (...args) {
          window.pushReads++
          return request.apply(this, args)
        }
        const original = PushManager.prototype.getSubscription
        PushManager.prototype.getSubscription = function () {
          window.pushReads++
          return original.call(this)
        }
        return true
      })
      await page.keyboard.type("Notification settings")
      await page
        .getByText("Notification settings…", { exact: true })
        .first()
        .click()
      const notices = page.locator("[data-smith-notification-settings]")
      await notices.getByText("Silence while you're at your computer").waitFor()
      await notices.getByRole("button", { name: "Send test…" }).waitFor()
      await page.waitForFunction(() => {
        const row = document
          .querySelector("[data-smith-web-push]")
          ?.closest("li")
        return !!row && !/Checking…|Updating…/.test(row.textContent)
      })
      if (reads) assert.equal(await page.evaluate(() => window.pushReads), 0)
      await capture("notification-settings")
      if (review) {
        await size(390)
        await capture("notifications-390")
        await size(1380)
      }
      await page.keyboard.press("Escape")
      assert.ok(
        !existsSync(join(dir, "smith-push.json")),
        "Reading notification settings must not generate credentials"
      )
      const settings = page.locator("[data-smith-settings]")
      await settings.waitFor({ state: "hidden" })
      await role("button", "Settings").click()
      await settings
        .locator('[data-smith-settings-nav="models"][aria-current=page]')
        .waitFor()
      await capture("settings")
      if (review) {
        await settings
          .locator('[data-smith-settings-nav="preferences"]')
          .click()
        await capture("preferences")
      }
      await page.keyboard.press("Escape")
      await settings.waitFor({ state: "hidden" })
      if (review) {
        const inbox = page.locator("[data-coding-inbox-entry]:visible").first()
        await inbox.click()
        await page.locator("[data-coding-inbox-empty]").first().waitFor()
        await capture("inbox")
        await inbox.click()
      }
      await role("button", "Add project").click()
      await capture("new-project")
      await role("button", "Choose").click()
      await role("option", "Browse…").click()
      await role("combobox", "Search…").fill(project + "/")
      await page.getByRole("option", { name: /^Use / }).click()
      await role("button", "Create").click()
      await role("link", "New agent in Project").waitFor()
      assert.equal(
        await role("textbox", "Message").getAttribute("aria-placeholder"),
        "Ask anything…"
      )
      const worktreeButton = role("button", "Worktree")
      await worktreeButton.click()
      await role("button", "Worktree ✓").click()
      await role("combobox", "Tool profile").selectOption(
        "preset:restricted-builder"
      )
      await role("combobox", "Tool profile").selectOption("researcher-web")
      if (review) {
        await worktreeButton.click()
        await capture("options")
        for (const width of [320, 390]) {
          await size(width)
          await role("combobox", "Tool profile").waitFor()
          await capture("options-" + width)
        }
        await role("combobox", "Model").click()
        await page.locator("[data-providers-models]:visible").first().waitFor()
        await capture("picker-390")
        await page.keyboard.press("Escape")
        await size(1380)
        if (await role("button", "Worktree ✓").isVisible())
          await role("button", "Worktree ✓").click()
      }
      await role("combobox", "Tool profile").selectOption("full")
      await role("textbox", "Message").fill(
        "Build a responsive project gallery. Keep the project names readable on mobile and make sure it still works in a narrow split pane."
      )
      await role("button", "Send").click()
      const command = async (...args) =>
        JSON.parse(
          (
            await promisify(execFile)(
              process.execPath,
              [cli, "agent", ...args, "--dir", dir, "--json"],
              { encoding: "utf8", timeout: 25000 }
            )
          ).stdout
        )
      await page.getByText("Grid", { exact: true }).first().waitFor()
      const waiting = (await command("list")).sessions.find(
        (s) => s.run === "busy"
      )
      const current = await command("show", waiting.id)
      assert.equal(current.needsInput, true)
      assert.equal(current.question.prompt, "Which layout?")
      assert.deepEqual(current.question.options, ["Grid", "List"])
      await page.getByText("Grid", { exact: true }).first().click()
      await capture("question")
      const working = page
        .locator('[data-coding-rail] [data-state="working"]:visible')
        .first()
      if (await working.count()) {
        const [glyph, name] = await working.evaluate((state) => {
          const row = state.closest("li").querySelector("[data-coding-row]")
          const text = document.createRange()
          const words = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
          text.selectNodeContents(words.nextNode())
          return [
            state.getBoundingClientRect().right,
            text.getBoundingClientRect().left,
          ]
        })
        assert.ok(glyph <= name, `Status covers the name: ${glyph} > ${name}`)
      }
      await role("button", "Submit").first().click()
      const reply = page.getByText("Smith Next test reply.", { exact: true })
      await reply.waitFor()
      await capture("toast")
      const ui = await page.evaluate(() => {
        const element = document.querySelector("[data-smith-composer-footer]")
        const footer = document.querySelector("[data-coding-rail-foot]")
        const stray = document.createElement("div")
        stray.className = "size-8"
        document.body.append(stray)
        const unrelated = stray.offsetWidth
        stray.remove()
        return [
          element && getComputedStyle(element).display,
          footer && getComputedStyle(footer).display,
          unrelated !== 32,
        ]
      })
      assert.deepEqual(ui, ["flex", "flex", true])
      const search = role("searchbox", "Search agents")
      const searchKey = process.platform === "darwin" ? "Control+s" : "Alt+s"
      if (review) {
        await (await sidebarToggle(false)).click()
        await sidebarToggle(true)
        await page
          .getByRole("button", { name: "Copy answer" })
          .first()
          .waitFor()
        await capture("session-collapsed")
        await page.keyboard.press(searchKey)
        await page.waitForFunction(
          () =>
            document.activeElement?.getAttribute("aria-label") ===
            "Search agents"
        )
      }
      await search.fill("test reply")
      await role("region", "Matching messages")
        .getByRole("link")
        .first()
        .waitFor()
      await capture("search")
      const found = await command("search", "test reply")
      assert.ok(
        found.hits.some(
          (h) => h.session === waiting.id && h.role === "assistant"
        )
      )
      const hit = found.hits.find(
        (h) => h.session === waiting.id && h.role === "assistant"
      )
      const messages = await command(
        "read",
        waiting.id,
        "--conversation",
        String(hit.conversation),
        "--entry",
        String(hit.entry)
      )
      assert.ok(
        messages.messages.some((row) =>
          row.text.includes("Smith Next test reply.")
        )
      )
      await search.fill("")
      await page
        .locator("[data-transcript-markdown] code")
        .filter({ hasText: "minmax()" })
        .first()
        .waitFor()
      await page
        .locator("[data-transcript-markdown] strong")
        .filter({ hasText: "Grid layout" })
        .first()
        .waitFor()
      await search.blur()
      const dismiss = role("button", "Dismiss notification")
      if (await dismiss.first().isVisible()) await dismiss.first().click()
      await page
        .locator('[data-slot="tooltip-content"]:visible')
        .filter({ hasText: "Collapse sidebar" })
        .waitFor({ state: "hidden" })
      await capture("conversation")
      if (review) {
        await role("button", "Filter agents by status").click()
        const working = role("menuitemcheckbox", "Working")
        await working.click()
        assert.equal(await working.getAttribute("aria-checked"), "true")
        await capture("filters")
        const label = await working.locator("svg").boundingBox()
        const menuRow = await working.boundingBox()
        assert.ok(
          label.x > menuRow.x + menuRow.width / 2,
          "Filter checks belong at the trailing edge"
        )
        await page.keyboard.press("Escape")
        await role("button", "Remove Working filter").click()
        const pinned = page
          .locator(
            '[data-coding-rail] [data-coding-item-of="session"] a[data-coding-row]'
          )
          .first()
        await pinned.waitFor()
        await pinned.click({ button: "right" })
        await capture("agent-menu")
        // An agent's settings are the same dialog, one level further in.
        await role("menuitem", "Settings").click()
        await settings
          .locator('[data-smith-settings-nav="general"][aria-current=page]')
          .waitFor()
        await capture("agent-settings")
        await settings.locator("[data-smith-settings-scope]").click()
        await page.getByRole("option", { name: /^Project/ }).waitFor()
        assert.equal(await page.getByRole("option").count(), 3)
        await page.getByRole("option", { name: /^Project/ }).click()
        await settings.locator('[data-smith-settings-nav="tools"]').click()
        await settings.getByText("From Global").first().waitFor()
        await page.keyboard.press("Escape")
        await settings.waitFor({ state: "hidden" })
        await page.getByRole("textbox", { name: "Message" }).waitFor()
      }
      if (review) {
        const file = page.waitForEvent("filechooser")
        await page.locator("[data-composer-attach]:visible").first().click()
        await (await file).setFiles(join(project, "example.txt"))
        await page
          .locator("[data-composer]")
          .getByText("example.txt", { exact: false })
          .first()
          .waitFor()
        await capture("attachment")
        await size(390)
        await capture("attachment-390")
        await size(1380)
        const editor = role("textbox", "Message")
        await editor.focus()
        await editor.press("End")
        await editor.press("Backspace")
        await editor.press("Backspace")
        await editor.fill("")
        await page
          .locator("[data-composer]")
          .getByText("example.txt", { exact: false })
          .first()
          .waitFor({ state: "hidden" })
      }
      // Simulate a long project list without creating hundreds of sessions.
      const rail = page.locator("[data-coding-sidebar] [data-coding-rail]")
      const archiveFold = rail.locator("[data-coding-archive-fold]").first()
      await archiveFold.waitFor()
      assert.ok(
        (await archiveFold.boundingBox()).y > 680,
        "Archive should rest by the footer"
      )
      await rail.evaluate((el) => (el.style.minHeight = "2200px"))
      await archiveFold.scrollIntoViewIfNeeded()
      await sidebarToggle(false)
      await rail.evaluate((el) => el.style.removeProperty("min-height"))
      await page
        .locator("[data-coding-sidebar] [data-coding-rail-actions]")
        .scrollIntoViewIfNeeded()

      assert.deepEqual(notifications, [
        "An agent needs your input.",
        "An agent finished a turn.",
      ])
      if (review) {
        await page.locator("[data-transcript-activity]").first().click()
        await page.locator("[data-transcript-steps]:visible").first().waitFor()
        await capture("steps")
        await page
          .locator("[data-pane-tab][data-active] [data-pane-close]")
          .first()
          .click({ force: true })
      }
      const code = "function total(items) {\n  return items.length\n}\n"
      const source = join(project, "total.ts")
      if (both) writeFileSync(source, code.repeat(60))
      await show("Files")
      await page.getByText("example.txt", { exact: true }).first().waitFor()
      await capture("files")
      if (both) {
        await page.locator('[data-files-entry="example.txt"]').first().click()
        await page
          .locator("[data-pane-tab][data-pane-pending]")
          .first()
          .waitFor()
        await capture("file-viewer")
        // Edited here, saved to the same disk.
        const file = join(project, "example.txt")
        const original = readFileSync(file, "utf8")
        await role("button", "Edit example.txt").click()
        const text = role("textbox", "Text of example.txt")
        await text.waitFor()
        assert.equal(await text.inputValue(), original)
        await text.fill("One")
        await page.keyboard.press("End")
        await page.keyboard.press("Tab")
        await page.keyboard.type("two")
        assert.equal(await text.inputValue(), "One  two")
        await page.keyboard.press("ControlOrMeta+s")
        await page
          .locator("[data-smith-editor]:visible")
          .getByRole("status")
          .getByText("Saved", { exact: true })
          .waitFor()
        assert.equal(readFileSync(file, "utf8"), "One  two")
        // An agent writes it meanwhile: an unchanged editor follows.
        writeFileSync(file, "From an agent")
        await page.waitForFunction(
          () =>
            document.querySelector("[data-smith-editor] textarea")?.value ===
            "From an agent"
        )
        await text.fill("Mine")
        writeFileSync(file, "Agent again")
        await role("button", "Keep mine").waitFor()
        await capture("editor-conflict")
        assert.equal(readFileSync(file, "utf8"), "Agent again")
        await role("button", "Keep mine").click()
        await role("button", "Done").click()
        await page
          .locator("[data-files-text]:visible")
          .getByText("Mine", { exact: true })
          .waitFor()
        assert.equal(readFileSync(file, "utf8"), "Mine")
        writeFileSync(file, original)
        await page
          .locator("[data-files-text]:visible")
          .getByText(original.trim(), { exact: true })
          .waitFor()
        // The colored text and the field over it must lie on the same lines.
        await role("tab", "Files").click()
        await page.locator('[data-files-entry="total.ts"]').first().click()
        // A comment on lines goes into the message, with their code.
        const gutter = page.locator("[data-files-gutter]:visible").first()
        await page.getByText("function total").first().waitFor()
        const numbers = await gutter.boundingBox()
        const each = await gutter.evaluate((node) => {
          const { paddingTop, paddingBottom } = getComputedStyle(node)
          const pad = parseFloat(paddingTop) + parseFloat(paddingBottom)
          return {
            top: parseFloat(paddingTop),
            height:
              (node.getBoundingClientRect().height - pad) /
              node.textContent.split("\n").length,
          }
        })
        const line = (n) => ({
          position: {
            x: numbers.width / 2,
            y: each.top + (n - 0.5) * each.height,
          },
        })
        await gutter.click(line(4))
        await gutter.click({ ...line(5), modifiers: ["Shift"] })
        await role("textbox", "Comment for the agent").fill("Handle null here.")
        assert.equal(await role("spinbutton", "Last line").inputValue(), "5")
        await capture("file-comment")
        await role("button", "Add to message").click()
        await page.waitForFunction(() => {
          const text = document.querySelector("[data-message]")?.innerText ?? ""
          return (
            /^total\.ts:L4-L5: Handle null here\./.test(text) &&
            text.includes("return items.length")
          )
        })
        await capture("file-comment-added")
        await role("textbox", "Message").first().click()
        await page.keyboard.press("ControlOrMeta+a")
        await page.keyboard.press("Backspace")
        await role("button", "Edit total.ts").click()
        const editor = page.locator("[data-smith-editor]:visible")
        await editor.locator('[data-code-look="colored"]').first().waitFor()
        const field = editor.locator("textarea")
        const boxes = await editor.evaluate((node) => {
          const [gutter, pre] = node.querySelectorAll("pre")
          const input = node.querySelector("textarea")
          return {
            heights: [gutter, pre, input].map((each) => each.scrollHeight),
            fits: input.scrollHeight <= input.clientHeight,
            fonts: [pre, input].map((each) => {
              const style = getComputedStyle(each)
              return [
                style.fontFamily,
                style.fontSize,
                style.lineHeight,
                style.letterSpacing,
                style.tabSize,
              ].join()
            }),
          }
        })
        assert.equal(boxes.fonts[0], boxes.fonts[1])
        assert.ok(boxes.fits, JSON.stringify(boxes))
        await field.evaluate((node) => {
          node.focus()
          node.setSelectionRange(23, 23)
        })
        await page.keyboard.type("\n// Counts the items")
        assert.match(await field.inputValue(), /\{\n\/\/ Counts the items/)
        // Colored in the same frame, not a moment later.
        assert.equal(
          await editor.locator('[data-code-look="plain"]:visible').count(),
          await editor.locator('[data-code-look="plain"]:visible').evaluateAll(
            (all) =>
              all.filter((each) => {
                const box = each.getBoundingClientRect()
                return box.bottom < 0 || box.top > innerHeight
              }).length
          )
        )
        await capture("editor")
        await role("button", "Cancel").click()
        await role("button", "Discard changes?").click()
        await editor.waitFor({ state: "hidden" })
        assert.equal(readFileSync(source, "utf8"), code.repeat(60))
        rmSync(source)
        await page
          .locator("[data-pane-tab][data-pane-pending] [data-pane-close]")
          .first()
          .click({ force: true })
        await role("tab", "Files").click()
      }
      if (review) {
        writeFileSync(
          join(project, "example.txt"),
          "Example content updated\nAnother line\n"
        )
        await show("Changes")
        await page.locator("[data-vcs-pane]").waitFor()
        await page.locator("[data-vcs-diff]").first().waitFor()
        await capture("changes")
        await role("button", "Split").click()
        await page.locator('[data-vcs-diff="split"]').first().waitFor()
        await capture("changes-detail")
        await role("button", "Unified").click()
        writeFileSync(join(project, "example.txt"), "Example content")
      }
      await show("Terminals")
      const box = (name) => role("tab", name).boundingBox()
      const chat = await box("Conversation")
      const files = await box("Files")
      assert.ok(files.x > chat.x + 150, "Files should split to the right")
      assert.ok(
        (await box("Terminals")).y > chat.y + 100,
        "Terminal should split down"
      )
      // Exercise the actual PTY and its reconnection, not just the pane. Shell
      // state must survive both the server process and the browser page.
      if (process.platform !== "win32") {
        const terminal = page.locator(
          '[data-terminal-state="connected"] [data-terminal-input]'
        )
        const type = async (line) => {
          await terminal.waitFor({ state: "attached" })
          await terminal.focus()
          await page.keyboard.type(line)
          await page.keyboard.press("Enter")
        }
        const output = join(project, "terminal-result")
        const waitForOutput = async () => {
          for (let i = 0; i < 80; i++) {
            if (existsSync(output) && readFileSync(output, "utf8").length)
              return readFileSync(output, "utf8")
            await new Promise((r) => setTimeout(r, 100))
          }
          throw new Error("The terminal did not run in the project")
        }
        await page.locator("[data-terminals-new]").first().click()
        await type(
          'export SMITH_FIXTURE=$$; echo "$SMITH_FIXTURE" >terminal-result'
        )
        const pid = await waitForOutput()
        assert.match(pid, /^\d+\n$/)
        rmSync(output)
        writeFileSync(
          join(dir, "smith-notifications.json"),
          JSON.stringify({
            ntfy: origin + "/phone",
            silencePhoneAtComputer: true,
          })
        )
        restarted = true
        run("restart", "--port", new URL(home).port)
        await page.reload()
        await role("tab", "Terminals").click()
        await type('echo "$SMITH_FIXTURE" >terminal-result; exit')
        assert.equal(await waitForOutput(), pid)
        await page.locator('[data-terminal-state="ended"]').first().waitFor()
        rmSync(output)
      }
      const archive = join(root, "closed.sqlite")
      const db = new DatabaseSync(archive)
      try {
        db.exec(`CREATE TABLE conversations(id INTEGER PRIMARY KEY);
 CREATE TABLE documents(id INTEGER PRIMARY KEY,kind TEXT,scope_kind TEXT,owner_id INTEGER,retired_at INTEGER);
 CREATE TABLE document_revisions(document_id INTEGER,seq INTEGER,kind TEXT,content TEXT,PRIMARY KEY(document_id,seq));
 CREATE TABLE entries(id INTEGER PRIMARY KEY,conversation_id INTEGER,record TEXT);
 INSERT INTO conversations VALUES (1);
 INSERT INTO documents VALUES(1,'smith.session','conversation',1,NULL);
 INSERT INTO document_revisions VALUES(1,1,'base','{"name":"Legacy fixture"}');
 INSERT INTO entries VALUES(1,1,'{"kind":"pi.user","model":[{"role":"user","content":"Archived message"}]}');`)
      } finally {
        db.close()
      }
      run("legacy", "attach", archive)
      await show("Legacy archive")
      await capture("archive")
      await role("button", "Browse attached snapshot").click()
      await role("button", "Legacy fixture s1").click()
      await page.getByText("Archived message", { exact: true }).waitFor()
      await role("button", "Continue in composer").click()
      await capture("archive-review")
      if (review) {
        await size(320, 690)
        await role("tab", "Legacy archive").click()
        const browseAgain = async () => {
          await role("button", "Browse attached snapshot").click()
          await role("button", "Legacy fixture s1").click()
          await page.getByText("Archived message", { exact: true }).waitFor()
        }
        await browseAgain()
        await capture("archive-320")
        await size(1380)
        await role("tab", "Legacy archive").click()
        await browseAgain()
        await role("button", "Continue in composer").click()
      }
      await role("button", "Insert unsent draft").click()
      await page.getByText(/Inserted an unsent draft/).waitFor()
      await page.waitForFunction(() =>
        document
          .querySelector("[data-message]")
          ?.textContent?.includes("Archived message")
      )
      await role("textbox", "Message").fill("")
      run("legacy", "detach")
      await role("button", "Clear view").click()
      await show("Jobs")
      await role("region", "Background jobs").waitFor()
      await capture("jobs-empty")
      await show("Timers")
      await role("region", "Scheduled reminders").waitFor()
      await show("Browser")
      const address = role("textbox", "Dev server address")
      await address.fill(origin)
      await address.press("Enter")
      await page
        .frameLocator('iframe[title="Browser preview"]')
        .getByText("Local preview")
        .waitFor()
      const iframe = page.locator('iframe[title="Browser preview"]')
      await page.waitForFunction(() => {
        const frame = document.querySelector('iframe[title="Browser preview"]')
        return (
          frame &&
          frame.clientHeight > 400 &&
          Math.abs(frame.clientHeight - frame.parentElement.clientHeight) <= 1
        )
      })
      const gallery = page
        .frameLocator('iframe[title="Browser preview"]')
        .locator("figure")
      await gallery.last().waitFor()
      const cardCount = () =>
        gallery.evaluateAll(
          (cards) => new Set(cards.map((c) => c.offsetLeft)).size
        )
      assert.equal(await cardCount(), 1)
      await capture("browser")
      await role("combobox", "Viewport").selectOption("Phone")
      await page.waitForFunction(
        () =>
          document.querySelector('iframe[title="Browser preview"]')
            .clientWidth === 390
      )
      assert.equal(await iframe.evaluate((frame) => frame.clientHeight), 844)
      await role("combobox", "Viewport").selectOption("Fit")
      if (review) await capture("fit-restored")
      await show("GitHub")
      await role("group", "GitHub").waitFor()
      if (github) {
        await githubReview({ page, role, size, capture, show, git })
        assert.deepEqual(errors, [])
        return
      }
      await page
        .getByText("Select a Git repository with a github.com origin.", {
          exact: true,
        })
        .waitFor()
      await capture("github")
      await show("Agent")
      await page.getByText("Context window", { exact: true }).waitFor()
      if (review) {
        await size(1100, 760)
        await capture("split-1100")
        await size(960, 720)
        const caption = page.locator("[data-smith-split-title]")
        await caption
          .filter({ hasText: "Build a responsive project gallery" })
          .waitFor()
        assert.equal(await caption.locator("small").innerText(), "Project")
        await capture("split-960")
        const ended = page
          .locator('[data-terminal-state="ended"] [data-terminal-screen]')
          .first()
        if (await ended.isVisible()) {
          assert.ok(
            await ended.evaluate((screen) => {
              if (screen.scrollWidth <= screen.clientWidth) return true
              screen.scrollLeft = 20
              const canPan = screen.scrollLeft > 0
              screen.scrollLeft = 0
              return canPan
            })
          )
        }
        await size(1380)
        await caption.waitFor({ state: "detached" })
        await page.mouse.move(0, 0)
        await capture("tabstrip")
        const split = page
          .locator('[data-pane-divider][aria-orientation="vertical"]:visible')
          .first()
        const before = (await split.boundingBox()).x
        await split.press("ArrowLeft")
        await page.waitForFunction(
          (previous) =>
            document
              .querySelector('[data-pane-divider][aria-orientation="vertical"]')
              .getBoundingClientRect().x <
            previous - 1,
          before
        )
        await split.press("ArrowRight")
        await role("tab", "Agent").click({ button: "right" })
        await page.locator("[data-pane-menu]:visible").first().waitFor()
        await capture("tab-menu")
        await page.keyboard.press("Escape")
        // Drag across the previous tab; restore the original layout and selection.
        const reorder = async (from, to) => {
          const old = await box(from),
            target = await box(to)
          await page.mouse.move(old.x + old.width / 2, old.y + old.height / 2)
          await page.mouse.down()
          await page.mouse.move(target.x + 12, target.y + target.height / 2, {
            steps: 12,
          })
          await page
            .locator("[data-pane-insert]")
            .first()
            .waitFor({ state: "attached" })
          await page.mouse.up()
          await page.waitForFunction(
            ([a, b]) => {
              const names = Array.from(
                document.querySelectorAll("[data-pane-title]"),
                (n) => n.textContent
              )
              return (
                names.indexOf(a) >= 0 && names.indexOf(a) < names.indexOf(b)
              )
            },
            [from, to]
          )
        }
        await reorder("Agent", "GitHub")
        await reorder("GitHub", "Agent")
        await role("tab", "Agent").click()
      }
      const band = page
        .locator("[data-smith-band]")
        .filter({ has: role("tab", "Agent") })
      const stepLeft = band.getByRole("button", { name: "Scroll tabs left" })
      const stepRight = band.getByRole("button", { name: "Scroll tabs right" })
      await stepLeft.click()
      await band
        .locator('[aria-label="Scroll tabs right"][aria-disabled="false"]')
        .waitFor()
      await stepRight.click()
      await band
        .locator('[aria-label="Scroll tabs right"][aria-disabled="true"]')
        .waitFor()
      await page.waitForFunction(() => {
        const active = [
          ...document.querySelectorAll("[data-pane-tab][data-active]"),
        ].find((node) => node.textContent.includes("Agent"))
        const rect = active?.getBoundingClientRect(),
          band = active
            ?.closest("[role=tablist]")
            ?.parentElement?.getBoundingClientRect()
        return (
          rect &&
          band &&
          rect.left >= band.left - 1 &&
          rect.right <= band.right + 1
        )
      })
      if (process.env.SMITH_NEXT_SCREENSHOTS) {
        mkdirSync(process.env.SMITH_NEXT_SCREENSHOTS, { recursive: true })
        await page.screenshot({
          animations,
          path: join(process.env.SMITH_NEXT_SCREENSHOTS, "desktop.png"),
        })
      }
      await show("History")
      const firstCommit = page
        .getByRole("button", { name: /^Initial Smith fixture / })
        .first()
      await firstCommit.waitFor()
      await capture("history")
      if (both) {
        // The person's own Git, against a repository on this disk only.
        const remote = join(root, "remote.git")
        execFileSync("git", ["init", "-q", "--bare", remote])
        git("remote", "add", "origin", remote)
        const log = (dir, ref) =>
          execFileSync("git", ["-C", dir, "log", "-1", "--format=%s", ref], {
            encoding: "utf8",
          }).trim()
        const main = git("branch", "--show-current").toString().trim()
        const bar = page.locator("[data-smith-git]:visible").first()
        await role("button", "Refresh").first().click()
        await role("button", `Publish ${main} to origin`).click()
        await bar.getByText(`Published ${main} to origin.`).waitFor()
        assert.equal(log(remote, main), "Initial Smith fixture")
        writeFileSync(join(project, "example.txt"), "Changed content")
        writeFileSync(join(project, "notes.md"), "Notes")
        await role("button", "Refresh").first().click()
        await role("button", "Commit 2 changed files…").click()
        const dialog = page.locator("[data-smith-git-dialog]")
        const field = role("textbox", "Commit message")
        await field.waitFor()
        assert.ok(await role("button", "Commit").isDisabled())
        await dialog.getByRole("checkbox", { name: "notes.md" }).click()
        // The agent's own model writes it, from the chosen files only.
        await role("button", "Write for me").click()
        await page.waitForFunction(
          () =>
            document.querySelector("[data-smith-git-dialog] textarea").value ===
            "Change the example"
        )
        await capture("commit-dialog")
        // Closing it to look again keeps the message.
        await page.keyboard.press("Escape")
        await dialog.waitFor({ state: "hidden" })
        await role("button", "Commit 2 changed files…").click()
        assert.equal(await field.inputValue(), "Change the example")
        await dialog.getByRole("checkbox", { name: "notes.md" }).click()
        await role("button", "Commit and push").click()
        await dialog.waitFor({ state: "hidden" })
        await bar
          .getByText(/Committed 1 file as .* Pushed 1 commit\./)
          .waitFor()
        assert.equal(log(remote, main), "Change the example")
        await page
          .getByRole("button", { name: /^Change the example / })
          .first()
          .waitFor()
        await capture("git-bar")
        await show("Changes")
        await page.locator("[data-smith-git]:visible").first().waitFor()
        await capture("git-changes")
        await show("History")
        // Discarding asks in place, and touches that file only.
        await role("button", "Commit 1 changed file…").click()
        await role("button", "Discard changes in notes.md").click()
        await role("button", "Discard changes?").click()
        await dialog.waitFor({ state: "hidden" })
        assert.ok(!existsSync(join(project, "notes.md")))
        await role("button", `Branch: ${main}`).click()
        await dialog.getByRole("searchbox").fill("topic/ui")
        await capture("branch-dialog")
        await dialog.getByRole("button", { name: "Create topic/ui" }).click()
        await role("button", "Branch: topic/ui").waitFor()
        assert.equal(
          git("branch", "--show-current").toString().trim(),
          "topic/ui"
        )
        await role("button", "Branch: topic/ui").click()
        await dialog.getByRole("button", { name: main, exact: true }).click()
        await role("button", `Branch: ${main}`).waitFor()
        git("remote", "remove", "origin")
        git("reset", "-q", "--hard", "HEAD~1")
        git("branch", "-D", "topic/ui")
        await role("button", "Refresh").first().click()
        await firstCommit.click()
        await capture("commit")
      }
      await show("Todos")
      const task = role("checkbox", "Check splits")
      await capture("todos")
      await task.click()
      await page.waitForFunction(
        () =>
          document.querySelector(
            '[aria-label="Session todos"] input[type=checkbox]'
          )?.checked
      )
      if (review) {
        const input = role("textbox", "New todo")
        const label = "Check keyboard selection on the smallest phone"
        await input.fill(label)
        await input.press("Enter")
        const item = role("checkbox", label)
        await item.waitFor()
        await item.press("Space")
        await page.waitForFunction(
          () =>
            document.querySelectorAll(
              '[aria-label="Session todos"] input[type=checkbox]:checked'
            ).length === 2
        )
        await capture("todos-keyboard")
        await role("button", "Remove " + label).click()
        await item.waitFor({ state: "hidden" })
      }
      await capture("todos-done")
      await page.reload()
      await task.waitFor()
      assert.ok(await task.isChecked())
      await reply.waitFor()
      await page.setViewportSize({ width: 390, height: 844 })
      await role("tablist", "Views").waitFor()
      await role("tab", "Conversation").click()
      await reply.waitFor()
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth
        )
      )
      await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" })
      await page.waitForFunction(() =>
        getComputedStyle(document.documentElement).colorScheme.includes("dark")
      )
      await page.evaluate(async () => {
        await Promise.allSettled(
          document
            .getAnimations()
            .filter((a) => a.effect?.getTiming().iterations !== Infinity)
            .map((a) => a.finished)
        )
      })
      if (process.env.SMITH_NEXT_SCREENSHOTS) {
        await page.screenshot({
          animations,
          path: join(process.env.SMITH_NEXT_SCREENSHOTS, "mobile.png"),
        })
      }
      if (review) {
        await size(320, 690)
        await capture("conversation-320")
        const last = page
          .locator("[data-transcript-markdown]:visible li")
          .last()
        const jump = role("button", "Jump to your previous message")
        await jump.waitFor()
        const row = await last.boundingBox()
        assert.ok(
          (await jump.boundingBox()).y >= row.y + row.height - 2,
          "Message jumps must not cover the last line of a reply"
        )
        const debug = await page.context().newCDPSession(page)
        await debug.send("Emulation.setTouchEmulationEnabled", {
          enabled: true,
          maxTouchPoints: 5,
        })
        await page.waitForFunction(() => matchMedia("(pointer:coarse)").matches)
        await size(320, 690)
        await capture("touch-320")
        await size(390)
        await capture("touch-390")
        // The editor on a phone: no zoom, and nothing wider than the screen.
        await show("Files")
        await page.locator('[data-files-entry="example.txt"]').first().click()
        await role("button", "Edit example.txt").click()
        const phoneField = role("textbox", "Text of example.txt")
        await phoneField.fill(
          "A changed line that is longer than this phone is wide\nTwo"
        )
        assert.equal(
          await phoneField.evaluate((node) => getComputedStyle(node).fontSize),
          "16px"
        )
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth
          )
        )
        await capture("editor-390")
        await role("button", "Cancel").click()
        await role("button", "Discard changes?").click()
        await role("tab", "Agent").click()
        await capture("touch-agent")
        await size(320, 690)
        await capture("agent-320")
        await size(390)
        // Changes on a phone, with new commits on both sides of the remote.
        const git = (...args) =>
          execFileSync(
            "git",
            [
              "-C",
              project,
              "-c",
              "user.name=A",
              "-c",
              "user.email=a@b",
              ...args,
            ],
            { stdio: "pipe" }
          )
        git("remote", "add", "origin", join(root, "remote.git"))
        git("fetch", "-q", "origin")
        const main = git("branch", "--show-current").toString().trim()
        git("branch", "-q", "-u", `origin/${main}`)
        mkdirSync(join(project, "src/components"), { recursive: true })
        writeFileSync(
          join(project, "src/components/gallery.tsx"),
          "export {}\n"
        )
        writeFileSync(join(project, "example.txt"), "Changed on a phone\n")
        git("commit", "-qam", "Here only")
        writeFileSync(join(project, "example.txt"), "Changed again\n")
        await show("Changes")
        const dialog = page.locator("[data-smith-git-dialog]")
        const fits = () =>
          page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth
          )
        for (const width of [390, 320]) {
          await size(width, 690)
          await role("button", "Commit 2 changed files…").waitFor()
          // The review under the bar follows by itself.
          await page
            .locator("[data-vcs-pane]:visible")
            .getByText("Changed again")
            .waitFor()
          assert.ok(await fits())
          await capture(`git-changes-${width}`)
          await role("button", "Commit 2 changed files…").click()
          await role("textbox", "Commit message").waitFor()
          assert.ok(await fits())
          await capture(`commit-${width}`)
          await role("button", "Close").click()
          await dialog.waitFor({ state: "hidden" })
        }
        await role("button", "1 to push and 1 to pull. Force push…").click()
        await dialog.waitFor()
        await capture("force-push-320")
        await role("button", "Cancel").click()
        await dialog.waitFor({ state: "hidden" })
        git("reset", "-q", "--hard", "HEAD~1")
        git("clean", "-qfd", "src")
        git("remote", "remove", "origin")
        await size(390)
        await role("tab", "Conversation").click()
        await debug.send("Emulation.setTouchEmulationEnabled", {
          enabled: false,
        })
        await debug.detach()
        await size(390)
      }
      if (review) {
        await page.keyboard.press(searchKey)
        await page.locator("[data-coding-drawer]").waitFor()
        await page.waitForFunction(
          () =>
            document.activeElement?.getAttribute("aria-label") ===
            "Search agents"
        )
        await capture("search-mobile")
        await role("button", "Close sidebar").click()
        await page.locator("[data-coding-drawer]").waitFor({ state: "hidden" })
      }
      const openDrawer = page.locator("[data-coding-rail-open]:visible").first()
      await openDrawer.click()
      await page.locator("[data-coding-drawer]").waitFor()
      await page.waitForFunction(
        () =>
          document
            .querySelector("[data-coding-drawer]")
            ?.getBoundingClientRect().x >= -1
      )
      await capture("drawer")
      await role("button", "Close sidebar").click()
      await page.locator("[data-coding-drawer]").waitFor({ state: "hidden" })
      if (engine !== chromium) {
        assert.deepEqual(errors, [])
        return
      }
      // Send through the owner socket to the live conversation, not an HTTP fixture.
      const { machines } = JSON.parse(run("machine", "list", "--json"))
      assert.ok(machines.some((m) => m.access === "use" && m.agentsWork))
      const mcp = new Client({ name: "smoke", version: "1" })
      try {
        await mcp.connect(
          new StdioClientTransport({
            command: process.execPath,
            args: [cli, "mcp", "--dir", dir],
          })
        )
        const reply = await mcp.callTool({
          name: "list_machines",
          arguments: {},
        })
        assert.deepEqual(JSON.parse(reply.content[0].text), { machines })
      } finally {
        await mcp.close()
      }
      const { projects } = JSON.parse(run("project", "list", "--json"))
      assert.equal(projects.length, 1)
      const workspace = projects[0].id
      const list = () =>
        JSON.parse(run("agent", "list", "--workspace", workspace, "--json"))
          .sessions
      const [session] = list()
      assert.equal(session.parent, workspace)
      assert.equal(
        run("agent", "send", session.id, "CLI smoke follow-up").trim(),
        session.id
      )
      await page.getByText("Follow-up received.", { exact: true }).waitFor()
      const created = run(
        "agent",
        "start",
        "CLI smoke",
        "--workspace",
        workspace
      ).trim()
      assert.notEqual(created, session.id)
      assert.ok(list().some((row) => row.id === created))
      const result = await command("wait", created, "--timeout", "10")
      assert.equal(result.answer, "Started from CLI.")
      assert.equal(
        (
          await command(
            "send",
            created,
            "CLI smoke follow-up",
            "--wait",
            "--timeout",
            "10"
          )
        ).answer,
        "Follow-up received."
      )
      assert.equal((await command("stop", created)).stopped, false)
      const isolated = await command(
        "start",
        project,
        "CLI smoke worktree",
        "--worktree",
        "--model",
        "smoke/smith-test",
        "--wait",
        "--timeout",
        "10"
      )
      assert.equal(isolated.answer, "Started from CLI.")
      assert.equal(
        readFileSync(join(isolated.worktree.folder, "example.txt"), "utf8"),
        "Example content"
      )
      assert.match(isolated.worktree.branch, /^smith\/agent-/)
      const copied = (folder) =>
        assert.equal(
          readFileSync(join(folder, ".env.local"), "utf8"),
          "FIXTURE=copied"
        )
      copied(isolated.worktree.folder)
      await page.setViewportSize({ width: 1380, height: 860 })
      await role("button", "Edit on a new branch").last().click()
      const tree = role("region", "Conversation branches")
      await tree.waitFor()
      await role("button", "Fork and edit").waitFor()
      await capture("branches")
      if (review) {
        // A clone is an agent of its own, with everything said so far.
        const original = page.url()
        const known = new Set(list().map((each) => each.id))
        await role("button", "Clone agent").click()
        await page.waitForFunction((url) => location.href !== url, original)
        const clone = list().find((each) => !known.has(each.id))
        assert.match(clone.name, /^Copy of /)
        const question = page
          .locator("[data-transcript-markdown]:visible")
          .getByText("Follow-up received.")
          .first()
        await question.waitFor()
        await capture("clone")
        const before = await page
          .getByText("Follow-up received.", { exact: true })
          .count()
        run("agent", "send", clone.id, "CLI smoke follow-up")
        await page.waitForFunction(
          (before) =>
            [...document.querySelectorAll("[data-transcript-markdown]")].filter(
              (each) => each.textContent.trim() === "Follow-up received."
            ).length > before,
          before
        )
        await page.goto(original)
        await role("button", "Edit on a new branch").last().waitFor()
        await role("tab", "Branches").click()
        if (!(await role("button", "Fork and edit").isVisible()))
          await role("button", "Edit on a new branch").last().click()
        await role("button", "Fork and edit").waitFor()
      }
      if (review) {
        const next = page.getByRole("button", { name: /^Next notification,/ })
        if (await next.isVisible()) {
          const before = await next.getAttribute("aria-label")
          await next.press("Enter")
          assert.notEqual(await next.getAttribute("aria-label"), before)
          await next.press("Escape")
        }
        await size(320, 690)
        await role("tab", "Branches").click()
        await role("button", "Fork and edit").waitFor()
        const alert = role("group", "Turn notifications")
        if (await alert.isVisible()) {
          const b = await alert.boundingBox()
          const tabs = await role("tablist", "Views").boundingBox()
          assert.ok(
            b.y + b.height <= tabs.y && b.x >= 40 && b.x + b.width <= 280,
            "Phone notification covers pane controls: " + JSON.stringify(b)
          )
        }
        await capture("branches-320")
        await size(390)
        if (await alert.isVisible()) {
          for (
            let i = 0;
            i < 3 && (await role("button", "Dismiss notification").isVisible());
            i++
          )
            await role("button", "Dismiss notification").click()
        }
        const label = role("tab", "Branches").locator("span").first()
        assert.ok(
          await label.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
          "Branches tab is truncated"
        )
        await capture("branches-390")
        await size(1380)
        await tree.waitFor()
      }
      await role("button", "Fork and edit").click()
      const field = role("textbox", "Message")
      await page.waitForFunction(() =>
        document
          .querySelector("[data-message]")
          ?.textContent?.includes("CLI smoke follow-up")
      )
      assert.equal(
        await page.getByText("Follow-up received.", { exact: true }).count(),
        0
      )
      await field.fill("CLI smoke edited")
      await role("button", "Send").click()
      await page.getByText("Started from CLI.", { exact: true }).waitFor()
      await tree.getByRole("button", { name: /Branch 1\b/ }).click()
      await role("button", "Restore branch").click()
      await page.getByText("Follow-up received.", { exact: true }).waitFor()
      await tree
        .getByRole("button", { name: /Assistant: Follow-up received/ })
        .click()
      await role("button", "Fork after message").click()
      await tree.getByRole("button", { name: /Branch 1\b/ }).click()
      await role("button", "Restore branch").click()
      await page.getByText("Follow-up received.", { exact: true }).waitFor()
      await tree
        .getByRole("heading", { name: "Main · 1", exact: true })
        .waitFor()
      await page.locator('[data-transcript="1"]:visible').waitFor()
      await field.fill(
        "CLI smoke scroll check\n" +
          Array.from({ length: 35 }, (_, i) => `Jump target ${i}`).join("\n")
      )
      await role("button", "Send").click()
      await page.getByText("Started from CLI.", { exact: true }).waitFor()
      const scroll = page.locator("[data-transcript-scroller]:visible").first()
      const position = () => scroll.evaluate((node) => node.scrollTop)
      const initialScroll = await position()
      await role("button", "Jump to your previous message").click()
      await page.waitForFunction(
        (before) =>
          document.querySelector("[data-transcript-scroller]").scrollTop <
          before - 1,
        initialScroll
      )
      await role("button", "Jump to your previous message").click()
      await role("button", "Jump to your next message").click()
      await page
        .locator("[data-transcript-to-end][data-shown] button")
        .first()
        .click()
      const job = await command(
        "start",
        project,
        "CLI smoke job",
        "--machine",
        machines[0].id
      )
      let latest
      for (let i = 0; i < 15; i++) {
        latest = await command("show", job.session)
        if (latest.answer === "Job completed.") break
        await new Promise((r) => setTimeout(r, 300))
      }
      assert.equal(latest.answer, "Job completed.")
      assert.equal(readFileSync(join(project, "job-result"), "utf8"), "done")
      const secondQuestion = await command(
        "start",
        project,
        "Ask me about the layout again"
      )
      let question
      for (let i = 0; i < 16 && !question; i++) {
        question = (await command("show", secondQuestion.session)).question
        if (!question) await new Promise((r) => setTimeout(r, 200))
      }
      assert.equal(question?.prompt, "Which layout?")
      await assert.rejects(
        command("answer", secondQuestion.session, current.question.id, "Grid")
      )
      await assert.rejects(
        command("answer", secondQuestion.session, question.id, "Incorrect")
      )
      const resolved = await command(
        "answer",
        secondQuestion.session,
        question.id,
        "Grid",
        "--wait",
        "--timeout",
        "12"
      )
      assert.equal(resolved.answer, "Smith Next test reply.")
      await assert.rejects(
        command("answer", secondQuestion.session, question.id, "Grid")
      )
      const checkout = await command(
        "start",
        project,
        "CLI smoke create checkout",
        "--wait",
        "--timeout",
        "15"
      )
      assert.equal(checkout.answer, "Checkout OK.")
      const trees = join(dir, "worktrees", "project")
      const [made] = readdirSync(trees).filter((name) =>
        name.startsWith("isolated-")
      )
      copied(join(trees, made))
      await field.fill("CLI smoke live browser")
      await role("button", "Send").click()
      await page.getByText("Ready to view.", { exact: true }).waitFor()
      await show("Agent browser")
      await role("button", "Show live browser").click()
      await page.locator('canvas[width="1280"][height="800"]').waitFor()
      page.once("dialog", (dialog) => dialog.accept())
      await capture("live-view")
      if (review) {
        const zoom = role("button", "Actual size")
        const stage = role("region", "Browser screenshot")
        await zoom.click()
        await page.waitForFunction(() => {
          const stage = document.querySelector(
            '[aria-label="Browser screenshot"]'
          )
          return stage.scrollLeft > 100 && stage.scrollWidth === 1280
        })
        await stage.press("ArrowRight")
        await capture("browser-zoom")
        await role("button", "Fit to pane").click()
        assert.equal(await stage.evaluate((el) => el.scrollLeft), 0)
        assert.equal(manualClicks.length, 0)
      }
      await role("button", "Take control").click()
      await role("button", "Scroll down").waitFor()
      await page.locator('canvas[data-control="ready"]').waitFor()
      assert.ok(await role("button", "Scroll down").isEnabled())
      if (review) {
        await role("timer", "Time left to release browser").waitFor()
        await capture("browser-control")
      }
      await page.locator('canvas[data-control="ready"]').click()
      for (let i = 0; i < 30 && !manualClicks.length; i++)
        await new Promise((r) => setTimeout(r, 100))
      assert.equal(manualClicks.length, 1)
      const [x, y] = manualClicks[0].split(",").map(Number)
      assert.ok(Math.abs(x - 640) < 10 && Math.abs(y - 400) < 10)
      page.once("dialog", (dialog) => dialog.accept())
      await role("button", "Release").click()
      await role("button", "Take control").waitFor()
      await role("timer", "Time left to release browser").waitFor({
        state: "detached",
      })
      await role("button", "Hide live browser").click()
      await field.fill("CLI smoke live browser close now")
      await role("button", "Send").click()
      await page.getByText("Closed browser.", { exact: true }).waitFor()
      const automated = await command(
        "start",
        project,
        "CLI smoke browser",
        "--wait",
        "--timeout",
        "25"
      )
      assert.equal(automated.answer, "Browser OK.")
      const builder = await command(
        "start",
        project,
        "CLI smoke builder",
        "--profile",
        "builder",
        "--wait",
        "--timeout",
        "10"
      )
      assert.equal(builder.answer, "Builder OK.")
      const custom = await command(
        "start",
        project,
        "CLI smoke restricted",
        "--profile",
        "preset:restricted-builder",
        "--wait",
        "--timeout",
        "12"
      )
      assert.equal(custom.answer, "Restricted.")
      await assert.rejects(
        command(
          "start",
          project,
          "CLI smoke restricted",
          "--profile",
          "preset:unknown"
        )
      )
      const restricted = await command(
        "start",
        project,
        "CLI smoke restricted",
        "--profile",
        "read-only",
        "--wait",
        "--timeout",
        "12"
      )
      assert.equal(restricted.answer, "Restricted.")
      if (process.platform === "darwin") {
        const checked = await command(
          "send",
          restricted.id,
          "CLI smoke sandbox",
          "--wait",
          "--timeout",
          "10"
        )
        assert.equal(checked.answer, "Sandbox OK.")
      }
      if (process.platform !== "win32")
        assert.equal(
          notifications.length,
          2,
          "Desktop activity should silence phone notifications"
        )
      await role("link", "New agent in Project").click()
      await role("textbox", "Message").fill("CLI smoke delegation")
      await role("button", "Send").click()
      await page.getByText("Child answered.", { exact: true }).waitFor()
      const child = page
        .locator("a[data-smith-subagent]")
        .filter({ hasText: "Sidecar" })
        .first()
      if (review) {
        await show("Agent")
        await page.getByText("Context window", { exact: true }).waitFor()
        await capture("sidecar")
      }
      await child.click()
      await page
        .getByRole("tab", { name: /Sidecar/ })
        .first()
        .waitFor()
      await role("link", "New agent in Project").click()
      await role("combobox", "Tool profile").selectOption("reviewer")
      await role("button", "Worktree").click()
      await role("textbox", "Message").fill("CLI smoke restricted from browser")
      await role("button", "Send").click()
      await page.getByText("Restricted.", { exact: true }).waitFor()
      await show("Agent")
      await role("button", "Tool profile reviewer").waitFor()
      const limited = await command(
        "start",
        project,
        "CLI smoke restricted",
        "--profile",
        "researcher-web",
        "--wait",
        "--timeout",
        "12"
      )
      assert.equal(limited.answer, "Restricted.")
      const reminder = await command(
        "start",
        project,
        "CLI smoke reminder",
        "--wait",
        "--timeout",
        "15"
      )
      assert.equal(reminder.answer, "Timer complete.")
      await role("link", "New agent in Project").click()
      await role("combobox", "Tool profile").selectOption("full")
      await role("textbox", "Message").fill("CLI smoke reminder cancel")
      await role("button", "Send").click()
      await page.getByText("Timer set.", { exact: true }).waitFor()
      await show("Timers")
      page.once("dialog", (dialog) => dialog.accept())
      await role("button", "Cancel timer").waitFor()
      await capture("timers")
      await role("button", "Cancel timer").click()
      await role("region", "Scheduled reminders")
        .getByText("cancelled", { exact: true })
        .waitFor()
      if (process.platform !== "win32" && process.env.SMITH_TEST_KEPT) {
        const kept = await command("start", project, "CLI smoke kept")
        const count = join(project, "kept-count")
        for (let i = 0; i < 40 && !existsSync(count); i++)
          await new Promise((r) => setTimeout(r, 150))
        assert.ok(existsSync(count), "Kept terminal never started")
        assert.equal((await command("show", kept.session)).run, "waiting")
        run("restart", "--port", new URL(home).port)
        writeFileSync(join(project, "kept-release"), "go")
        let answer
        for (let i = 0; i < 24; i++) {
          answer = (await command("show", kept.session)).answer
          if (answer === "Job completed.") break
          await new Promise((r) => setTimeout(r, 400))
        }
        assert.equal(readFileSync(count, "utf8"), "started\n")
        assert.equal(readFileSync(join(project, "kept-result"), "utf8"), "done")
        assert.equal(answer, "Job completed.")
      }
      if (review) {
        await role("link", "New agent in Project").click()
        await role("textbox", "Message").fill("CLI smoke job")
        await role("button", "Send").click()
        await page.getByText("Job completed.", { exact: true }).waitFor()
        await show("Jobs")
        await role("region", "Background jobs").waitFor()
        const details = role("region", "Background jobs")
          .locator("summary")
          .first()
        if (await details.isVisible()) await details.click()
        await capture("jobs")
      }
      assert.deepEqual(errors, [])
    } catch (error) {
      console.error(
        (
          await browser
            ?.contexts()[0]
            ?.pages()[0]
            ?.locator("body")
            .ariaSnapshot({ timeout: 1500 })
            .catch(() => undefined)
        )?.slice(-1100)
      )
      throw error
    } finally {
      await browser?.close()
      model.close()
      run("stop")
      endTerminals(root)
      rmSync(root, { recursive: true, force: true })
    }
  }
)
