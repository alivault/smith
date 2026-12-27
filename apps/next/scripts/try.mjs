// Tries a change in a real browser: a new Smith Next in its own folder, a model
// that answers from here, and one scratch file with the steps. Keep that file
// in /tmp, not in the repository.
//
//   node scripts/try.mjs /tmp/steps.mjs [--webkit] [--dark] [--phone]
//
//   export const reply = (text, { call }) => text.includes("ls") ? call("bash", { command: "ls" }) : "Done."
//   export default async ({ page, start, open, send, shot }) => {
//     await open(await start("Hello"))
//     await page.getByText("Done.").waitFor()
//     await shot("hello") // /tmp/smith-try/hello.png
//   }
import { execFile, execFileSync } from "node:child_process"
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
import { join, resolve, sep } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { promisify } from "node:util"
import { chromium, devices, webkit } from "playwright-core"

const [file] = process.argv.slice(2).filter((each) => !each.startsWith("--"))
const flag = (name) => process.argv.includes(`--${name}`)
const { default: steps, reply = () => "Done." } = await import(
  pathToFileURL(resolve(file)).href
)
const shots = "/tmp/smith-try"
const root = mkdtempSync(join(tmpdir(), "smith-try-"))
const dir = join(root, "data")
const project = join(root, "gallery")
mkdirSync(project)
mkdirSync(shots, { recursive: true })
execFileSync("git", ["init", "-q", "-b", "main"], { cwd: project })

const model = createServer(async (req, res) => {
  let body = ""
  for await (const chunk of req) body += chunk
  if (!req.url.endsWith("/chat/completions")) return res.writeHead(404).end()
  const { messages } = JSON.parse(body)
  const { content } = messages.at(-1)
  const text = typeof content === "string" ? content : JSON.stringify(content)
  // `ms`: how long the model takes to write it.
  const call = (name, input, ms = 0) => ({ name, input, ms })
  const answer = await reply(text, { call, messages })
  res.writeHead(200, { "Content-Type": "text/event-stream" })
  const event = (delta, finish_reason = null) =>
    res.write(
      `data: ${JSON.stringify({
        object: "chat.completion.chunk",
        id: "try",
        created: 1,
        model: "try",
        choices: [{ index: 0, delta, finish_reason }],
      })}\n\n`
    )
  if (typeof answer === "string") event({ role: "assistant", content: answer })
  // Text that comes bit by bit: `{ text, ms }`.
  else if ("text" in answer) {
    const size = Math.ceil((answer.text.length * 40) / answer.ms)
    for (let at = 0; at < answer.text.length; at += size) {
      event({ role: "assistant", content: answer.text.slice(at, at + size) })
      await new Promise((done) => setTimeout(done, 40))
    }
  } else {
    const input = JSON.stringify(answer.input)
    const size = answer.ms ? Math.ceil(input.length / 20) : input.length
    for (let at = 0; at < input.length; at += size) {
      const written = { arguments: input.slice(at, at + size) }
      const first = { id: `call_${messages.length}`, type: "function" }
      event({
        role: "assistant",
        tool_calls: [
          at === 0
            ? {
                index: 0,
                ...first,
                function: { name: answer.name, ...written },
              }
            : { index: 0, function: written },
        ],
      })
      if (answer.ms)
        await new Promise((done) => setTimeout(done, answer.ms / 20))
    }
  }
  event({}, answer.name ? "tool_calls" : "stop")
  res.end("data: [DONE]\n\n")
}).listen(0, "127.0.0.1")
await new Promise((ready) => model.once("listening", ready))

const cli = fileURLToPath(new URL("../bin/smith.mjs", import.meta.url))
// Not the synchronous one: the model answers from this process.
const run = async (...args) =>
  (
    await promisify(execFile)(process.execPath, [cli, ...args, "--dir", dir], {
      timeout: 60000,
    })
  ).stdout
let browser
try {
  mkdirSync(dir)
  // What the launcher marks its folder with: models can then be there first.
  writeFileSync(join(dir, ".smith-next"), "alivault.smith\n")
  writeFileSync(
    join(dir, "models.json"),
    JSON.stringify({
      providers: {
        try: {
          baseUrl: `http://127.0.0.1:${model.address().port}/v1`,
          api: "openai-completions",
          apiKey: "try",
          models: [{ id: "try", reasoning: true, input: ["text", "image"] }],
        },
      },
    })
  )
  const link = (await run("start", "--port", "0")).match(/https?:\/\/\S+/)[0]
  browser = await (flag("webkit")
    ? webkit.launch()
    : chromium.launch({ channel: "chrome" }))
  const context = await browser.newContext({
    ...(flag("phone") && devices["iPhone 15"]),
    colorScheme: flag("dark") ? "dark" : "light",
  })
  const page = await context.newPage()
  page.setDefaultTimeout(9000)
  page.on("pageerror", (error) => console.log("page:", error.message))
  await page.goto(link)
  await page.waitForURL((url) => !url.href.includes(link))
  const { origin } = new URL(page.url())
  await steps({
    browser,
    context,
    page,
    project,
    dir,
    run,
    origin,
    start: async (text, ...more) =>
      JSON.parse(
        await run(
          "agent",
          "start",
          project,
          text,
          "--model",
          "try/try",
          "--wait",
          "--json",
          ...more
        )
      ).id,
    send: (id, text, ...more) => run("agent", "send", id, text, ...more),
    open: (id) => page.goto(`${origin}/at/w/${id}`),
    shot: async (name) => {
      const path = join(shots, `${name}.png`)
      await page.screenshot({ path, scale: "css" })
      console.log(path)
    },
  })
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  await browser?.close()
  await run("stop").catch(() => {})
  model.closeAllConnections()
  model.close()
  endTerminals()
  rmSync(root, { recursive: true, force: true })
}

// A terminal outlives its server on purpose. End those of this folder.
function endTerminals() {
  if (process.platform === "win32") return 0
  const folder = realpathSync(root) + sep
  let ended = 0
  const all = execFileSync("ps", ["-axo", "pid=,args="], { encoding: "utf8" })
  for (const line of all.split("\n")) {
    const match = /^(\d+)\s.*pi-env hold (\S+) (\S+)$/.exec(line.trim())
    if (!match) continue
    try {
      const { holder, pid, exitCode, tag } = JSON.parse(
        readFileSync(join(match[2], `${match[3]}.json`), "utf8")
      )
      if (holder !== Number(match[1])) continue
      if (!`${tag?.folder}${sep}`.startsWith(folder)) continue
      if (exitCode === undefined && pid > 1) process.kill(pid, "SIGHUP")
      process.kill(holder, "SIGTERM")
      ended++
    } catch {
      // Ended by itself meanwhile, or not one we can read.
    }
  }
  return ended
}
