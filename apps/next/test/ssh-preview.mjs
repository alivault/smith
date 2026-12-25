// Exercise real port permissions, listener, pipes and Browser pane, without
// signing in to SSH. Only a temporary copy treats This device as an SSH host.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { once } from "node:events"
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { chromium, webkit } from "playwright-core"
import { said, answer, smithData } from "./smith-fixture.mjs"
import { endTerminals } from "./terminals.mjs"
const shots = process.env.SMITH_NEXT_SCREENSHOTS
function fixture(root, port) {
  const src = fileURLToPath(new URL("../", import.meta.url))
  const copy = join(root, "fixture")
  mkdirSync(copy)
  for (const part of ["package.json", "lib", "bin", "plugins"])
    cpSync(join(src, part), join(copy, part), { recursive: true })
  symlinkSync(join(src, "node_modules"), join(copy, "node_modules"), "junction")
  function replace(path, from, to) {
    const file = join(copy, path)
    const source = readFileSync(file, "utf8")
    assert.ok(source.includes(from))
    writeFileSync(file, source.replace(from, to))
  }
  for (const file of ["server.ts", "use-forwards.ts"])
    replace(
      `plugins/smith/preview/${file}`,
      'import { SshHost } from "@earendil-works/pi-roam/v1/ssh"',
      'import { ThisDevice as SshHost } from "@earendil-works/pi-roam/v1/environments"'
    )
  replace(
    "lib/runtime.mjs",
    "  patchSSH(patch)",
    `  patchSSH(patch)
 patch('plugins/radius/remote.ts', [['self.contribute(ForwardCarriers, [deviceCarrier({ forwards, store, port, origins: () => origins.value })]);','']])`
  )
  replace(
    "plugins/smith/preview/server.ts",
    "const tunnel = host?.smithTunnel",
    `const tunnel = host && {signal:new AbortController().signal,dial:()=>spawn(process.execPath,['-e',"const s=require('node:net').connect(${port},'127.0.0.1');process.stdin.pipe(s);s.pipe(process.stdout);s.on('close',()=>process.exit())"],{stdio:['pipe','pipe','ignore']})}`
  )
  replace(
    "plugins/smith/preview/server.ts",
    "import { randomBytes }",
    'import {spawn} from "node:child_process";import { randomBytes }'
  )
  return join(copy, "bin/smith.mjs")
}

test(
  "forward a development server and close it from Browser",
  { timeout: 120000 },
  async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "smith-next-ui-")))
    const dir = join(root, "data"),
      app = join(root, "gallery"),
      home = join(root, "smith")
    mkdirSync(app)
    const server = createServer((req, res) => {
      res.setHeader("content-type", "text/html")
      res.end("<h1>Gallery preview</h1><p>" + req.url + "</p>")
    }).listen(0, "127.0.0.1")
    await once(server, "listening")
    const cli = fixture(root, server.address().port)
    const run = (...args) =>
      execFileSync(process.execPath, [cli, ...args, "--dir", dir], {
        encoding: "utf8",
        timeout: 60000,
      })
    let browser
    try {
      const at = Date.now() - 9000
      smithData(
        home,
        [app],
        [
          {
            id: 1,
            meta: { cwd: app, name: "Check the layout" },
            entries: [
              { id: 1, ...said("Check the gallery.", at) },
              { id: 2, ...answer("Ready to preview.", at + 1) },
            ],
          },
        ]
      )
      run("start", "--port", "0")
      run("import", "--from", home)
      browser =
        process.env.SMITH_TEST_ENGINE === "webkit"
          ? await webkit.launch()
          : await chromium.launch(
              process.env.CHROMIUM_BIN ? {} : { channel: "chrome" }
            )
      const page = await browser.newPage({
        viewport: { width: 1200, height: 740 },
        reducedMotion: "reduce",
      })
      const errors = []
      page.on("pageerror", (e) => errors.push(e.message))
      page.setDefaultTimeout(10000)
      const button = (name) =>
        page.getByRole("button", { name, exact: true }).first()
      const capture = async (name) => {
        if (shots) {
          mkdirSync(shots, { recursive: true })
          await page.screenshot({ path: join(shots, name + ".png") })
        }
      }
      await page.goto(run("login").match(/https?:\/\/\S+/)[0])
      const rail = page.locator("[data-coding-sidebar]")
      await rail.getByText("gallery", { exact: true }).click()
      await rail.getByText("Check the layout", { exact: true }).click()
      await page.getByText("Ready to preview.").waitFor()
      await button("Add a view").click()
      await page
        .getByRole("menuitem", { name: "Browser", exact: true })
        .first()
        .click()
      const address = page.getByRole("textbox", { name: "Dev server address" })
      await page
        .getByRole("combobox", { name: "Load ports from" })
        .selectOption("machine")
      const temp = createServer().listen(0, "127.0.0.1")
      await once(temp, "listening")
      const port = temp.address().port
      await new Promise((resolve) => temp.close(resolve))
      await address.fill(`${port}/gallery?layout=grid`)
      await address.press("Enter")
      const open = button("Forward over SSH and open")
      await open.waitFor()
      await capture("ssh-confirm")
      await open.click()
      const frame = page.frameLocator('iframe[title="Browser preview"]')
      await frame.getByText("/gallery?layout=grid").waitFor()
      await capture("ssh-open")
      page.once("dialog", (dialog) => dialog.accept())
      await button("Close forward").click()
      await button("Close forward").waitFor({ state: "hidden" })
      await assert.rejects(fetch(`http://127.0.0.1:${port}/`))
      assert.deepEqual(errors, [])
    } finally {
      await browser?.close()
      server.close()
      server.closeAllConnections()
      try {
        run("stop")
      } finally {
        endTerminals(root)
        rmSync(root, { recursive: true, force: true })
      }
    }
  }
)
