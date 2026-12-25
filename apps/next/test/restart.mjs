// Smith Next works on itself: an agent restarts the server that it runs in, and
// a version that does not start gives way to the one before.
import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import { endTerminals } from "./terminals.mjs"

const source = fileURLToPath(new URL("..", import.meta.url))

test("restarts from inside, and back", { timeout: 120000 }, async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "smith-next-ui-")))
  const dir = join(root, "data")
  const app = join(root, "app")
  mkdirSync(app)
  for (const each of ["bin", "lib", "plugins", "package.json"])
    cpSync(join(source, each), join(root, "next", each), { recursive: true })
  symlinkSync(join(source, "node_modules"), join(root, "next", "node_modules"))
  const cli = join(root, "next", "bin", "smith.mjs")
  const run = (...args) =>
    execFileSync(process.execPath, [cli, ...args, "--dir", dir], {
      encoding: "utf8",
      timeout: 60000,
      stdio: ["ignore", "pipe", "pipe"],
    })
  const pid = () => run("status").match(/pid +(\d+)/)?.[1]
  const restart = ["restart", "--port", "0"]
  let asked = 0
  const model = createServer(async (request, response) => {
    for await (const part of request) void part
    const command = [cli, ...restart, "--dir", dir]
      .map((word) => `'${word}'`)
      .join(" ")
    const [delta, finish_reason] = asked++
      ? [{ content: "Back again." }, "stop"]
      : [
          {
            tool_calls: [
              {
                index: 0,
                id: "a",
                type: "function",
                function: {
                  name: "bash",
                  arguments: JSON.stringify({ command: `node ${command}` }),
                },
              },
            ],
          },
          "tool_calls",
        ]
    response.writeHead(200, { "content-type": "text/event-stream" })
    for (const choice of [
      { delta: { role: "assistant", ...delta } },
      { delta: {}, finish_reason },
    ])
      response.write(
        `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "none", choices: [{ index: 0, ...choice }] })}\n\n`
      )
    response.end("data: [DONE]\n\n")
  })
  await new Promise((ready) => model.listen(0, "127.0.0.1", ready))
  try {
    run("start", "--port", "0")
    writeFileSync(
      join(dir, "models.json"),
      JSON.stringify({
        providers: {
          local: {
            baseUrl: `http://127.0.0.1:${model.address().port}/v1`,
            api: "openai-completions",
            apiKey: "x",
            models: [{ id: "none" }],
          },
        },
      })
    )
    run(...restart)
    const first = pid()
    const agent = run("agent", "start", app, "Go", "--model", "local/none")
    let answer = ""
    for (const end = Date.now() + 40000; Date.now() < end; await delay(500)) {
      try {
        answer = run("agent", "show", agent.trim())
        if (answer.includes("Back again.")) break
      } catch {
        // Between the two servers.
      }
    }
    assert.match(answer, /Back again\./)
    const second = pid()
    assert.ok(second && second !== first)

    // It throws where every server starts.
    const server = join(root, "next", "plugins", "smith", "server.ts")
    appendFileSync(server, '\nthrow new Error("broken on purpose")\n')
    const broken = spawnSync(
      process.execPath,
      [cli, ...restart, "--dir", dir],
      { encoding: "utf8", timeout: 60000 }
    )
    assert.equal(broken.status, 1)
    assert.match(broken.stderr, /runs again, without your changes/)
    assert.ok(pid() && pid() !== second)
    assert.match(run("agent", "show", agent.trim()), /Back again\./)
  } finally {
    model.close()
    model.closeAllConnections()
    try {
      run("stop")
    } finally {
      endTerminals(root)
      rmSync(root, { recursive: true, force: true })
    }
  }
})
