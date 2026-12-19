#!/usr/bin/env node
/**
 * Start an isolated Smith for the native iOS app, with a fake model.
 * Adapted from `apps/ios/scripts/fake-smith.mjs` (branch ios-app), without
 * the fake GitHub.
 *
 *   node scripts/fake-smith.mjs [--port 3263] [--host 127.0.0.1] [--no-seed]
 *                               [--root $TMPDIR/smith-ios-swift-XXXX]
 *
 * - A fake OpenAI-compatible model server answers each prompt: first a
 *   `bash` tool call (`ls`), then a markdown answer, streamed word by word.
 *   A prompt with "slow" streams slowly, so you can try Stop. A prompt with
 *   "think" streams a thinking block first. A prompt with "diagram" adds a
 *   Mermaid diagram to the answer. A prompt with "ask" (or "ask
 *   multi", "ask confirm", "ask form", "ask text") makes the agent ask you a
 *   question first (ask_user). A prompt with "steps" runs three slow tool
 *   steps first (to try steer and the queue; "slow" makes them longer, "5
 *   steps" sets the number), and "short" answers "Done.". "code samples"
 *   answers with a code block in each language that the app colors.
 *   "tables" answers with the kinds of Markdown tables (`TABLES`).
 *   "giant" answers with one code block of 1,500 lines and one table of
 *   400 rows, to measure a single block that is too large for one row.
 *   "endless" streams the answer for about 10 minutes, and "long"
 *   streams it 100 times (about 2,000 lines) as fast as it can.
 *   "call <tool> {json}" (several with ";;") calls those tools; `$JOB` in
 *   the JSON is the ID of the last job that `job_start` started in the
 *   turn (`call job_start {"command":"…","name":"builder"};; call terminal
 *   {"action":"wait","id":"$JOB","pattern":"ready"}`). No real model is
 *   used.
 * - Smith runs from this checkout (`apps/smith/bin/smith.mjs`; build the
 *   server first with `pnpm --filter @smith/server build`), with its own
 *   temporary data folder and Pi agent folder. It does not touch ~/.smith
 *   or ~/.pi.
 * - "Tool tour" (seeded) has one finished call of each tool that the
 *   clients draw in their own way, some failed (`fake-tools.mjs`).
 * - Two demo projects get a few agents (unless --no-seed). smith-demo is
 *   a Git repository with three commits (two authors, one with a GitHub
 *   noreply email) and changes in the work tree: a staged edit, an edit in
 *   two places of a 60-line file (folds in the diff), and an untracked
 *   file. website is not a repository (the Changes tab says so).
 * - `--root` uses the folders of an earlier run again, with their agents
 *   (no new seed).
 * - It is a launcher, like `bin/smith.mjs`: when Smith restarts (Settings,
 *   Server, Restart), it exits with code 75, and this script starts it again.
 *
 * Stop it with Ctrl-C. The temporary folders stay in $TMPDIR/smith-ios-swift-*.
 */
import { execFileSync, spawn } from "node:child_process"
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { writeToolTour } from "./fake-tools.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const smithBin = resolve(here, "../../smith/bin/smith.mjs")
const args = process.argv.slice(2)
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : fallback
}
const port = Number(option("port", "3263"))
const host = option("host", "127.0.0.1")
const reuse = option("root", "")
const seed = !args.includes("--no-seed") && !reuse
if ([3141, 3142, 3150, 8081, 8097, 3197].includes(port)) {
  console.error("Do not use port 3141, 3142, 3150, 8081, 8097, or 3197.")
  process.exit(1)
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

// ---------------------------------------------------------------------------
// The fake model

/** Added to the answer of a prompt with "diagram". */
const DIAGRAM = `

The flow of a prompt:

\`\`\`mermaid
flowchart LR
  App[iOS app] -->|POST /api/prompt| Smith
  Smith --> Agent
  Agent -->|events| Smith
  Smith -->|SSE| App
\`\`\`
`

const ANSWER = `Here is what I found in the project.

## Summary

- **README.md** explains how to run the app.
- \`src/\` holds the code, and \`test/\` holds the tests.

\`\`\`ts
export function greet(name: string) {
  return \`Hello, \${name}!\`
}
\`\`\`

| File | Lines |
| --- | --- |
| README.md | 12 |
| src/index.ts | 48 |

See [the docs](https://smith.aliabbas.net) for more.`

/** The answer of a prompt with "tables": the kinds of Markdown tables. */
/** One code block of 1,500 lines and one table of 400 rows ("giant"). */
const GIANT = [
  "A large file and a large table.",
  "",
  "```ts",
  ...Array.from(
    { length: 1500 },
    (_, i) =>
      `export const value${i} = compute(${i}, "line ${i} of the giant file")`
  ),
  "```",
  "",
  "| File | Lines | Owner |",
  "| --- | ---: | --- |",
  ...Array.from(
    { length: 400 },
    (_, i) => `| src/module-${i}.ts | ${i * 7} | team ${i % 9} |`
  ),
  "",
  "That is all.",
].join("\n")

const TABLES = `Here are the open pull requests (the plan is in [NOTES.md](NOTES.md:1)):

| PR | What it does | Preview |
| --- | --- | --- |
| [#1536](https://github.com/alivault/smith/pull/1536) | Moves the composer controls into one row, so the effort pills and the model menu fit on a phone without wrapping. | [open](https://example.com/1536) |
| [#1541](https://github.com/alivault/smith/pull/1541) | **Fixes** the blank view after Send, with one owner of the scroll offset. | [open](https://example.com/1541) |
| [#1544](https://github.com/alivault/smith/pull/1544) | Adds \`smith forward\` status to the Machines dialog. | — |

Settings:

| Key | Value |
| --- | --- |
| Model | Opus 5.5 |
| Effort | High |
| Auto-Scroll | Off<br>(on for new agents) |

Build times by target:

| Target | Debug | Release | Size | Files | Warnings | Tests |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| Smith | 41.2 s | 188.7 s | 12.4 MB | 214 | 0 | 441 |
| Smith Widgets | 8.9 s | 31.0 s | 1.1 MB | 18 | 0 | 12 |
| Server | 12.5 s | 12.5 s | 3.8 MB | 302 | 0 | 8 |

A cell with code and a link:

| Command | Where | Notes |
| :---: | :--- | ---: |
| \`pnpm check\` | [README.md](README.md#L3) | ~~slow~~ about *4 s* for web |
| \`a \\| b\` | escaped pipe | 1 |
`

/** The answer of a prompt with "code samples": a block in each language. */
const CODE_SAMPLES = [
  "Code samples in the languages the app colors.",
  '```ts\nimport { readFile } from "node:fs/promises"\n\n// Read the config, or use the default.\nexport async function loadConfig(path: string): Promise<Config> {\n  const text = await readFile(path, "utf8").catch(() => "{}")\n  return { port: 3141, ...JSON.parse(text) } as Config\n}\n```',
  "```swift\n@MainActor\nfinal class Store: ObservableObject {\n  @Published var items: [String] = []\n\n  func load() async throws {\n    let (data, _) = try await URLSession.shared.data(from: url)\n    items = try JSONDecoder().decode([String].self, from: data)\n  }\n}\n```",
  '```python\ndef fib(n: int) -> list[int]:\n    """The first n Fibonacci numbers."""\n    a, b = 0, 1\n    result = []\n    for _ in range(n):  # loop\n        result.append(a)\n        a, b = b, a + b\n    return result\n```',
  '```bash\n#!/bin/sh\nset -eu\nfor file in "$@"; do\n  echo "Checking ${file}" && npm test -- "$file"\ndone\n```',
  '```json\n{\n  "name": "smith",\n  "version": "3.2.2",\n  "private": true,\n  "port": 3141,\n  "tags": ["agent", null]\n}\n```',
  "```yaml\nname: CI\non: [push]\njobs:\n  test:\n    runs-on: macos-15 # Apple silicon\n    steps:\n      - uses: actions/checkout@v4\n      - run: pnpm check\n```",
  '```html\n<!-- The card -->\n<div class="card" data-id="42">\n  <h2>Smith &amp; agents</h2>\n  <a href="/docs">Docs</a>\n</div>\n```',
  "```css\n.card:hover {\n  color: #ff6a00;\n  margin: 4px 8px; /* small */\n}\n@media (max-width: 600px) { .card { padding: 0.5rem; } }\n```",
  '```go\npackage main\n\nimport "fmt"\n\nfunc main() {\n\tfor i := 0; i < 3; i++ {\n\t\tfmt.Println("hello", i)\n\t}\n}\n```',
  '```rust\n#[derive(Debug)]\nstruct Point { x: i32, y: i32 }\n\nfn main() {\n    let p = Point { x: 1, y: 2 };\n    println!("{:?}", p); // print it\n}\n```',
  "```diff\n--- a/src/index.ts\n+++ b/src/index.ts\n@@ -1,3 +1,3 @@\n export const answer = 42\n-export const port = 3000\n+export const port = 3141\n```",
  "```markdown\n# Release notes\n\n- **New:** syntax colors in code blocks\n- See `README.md` and [the docs](https://smith.aliabbas.net)\n```",
].join("\n\n")

function lastMessage(messages) {
  return messages[messages.length - 1] ?? {}
}

function textOf(message) {
  const content = message?.content
  if (typeof content === "string") return content
  if (Array.isArray(content))
    return content
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .join("")
  return ""
}

function chunk(id, delta, finish = null) {
  return `data: ${JSON.stringify({
    id,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model: "fake",
    choices: [{ index: 0, delta, finish_reason: finish }],
  })}\n\n`
}

async function answer(request, response) {
  let body = ""
  for await (const part of request) body += part
  const payload = JSON.parse(body || "{}")
  const messages = payload.messages ?? []
  const last = lastMessage(messages)
  const userText = textOf(
    [...messages].reverse().find((message) => message.role === "user")
  )
  const slow = /slow/i.test(userText)
  const id = `chatcmpl-${Date.now()}`
  let closed = false
  response.on("close", () => (closed = true))
  response.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
  })
  const write = (text) => {
    if (!closed) response.write(text)
  }
  write(chunk(id, { role: "assistant", content: "" }))

  if (/think/i.test(userText) && last.role === "user") {
    for (const word of "Let me look at the files first, then answer.".split(
      " "
    )) {
      write(chunk(id, { reasoning_content: `${word} ` }))
      await sleep(40)
    }
  }

  // "call <tool> {json}" (several with ";;") makes the model call those
  // tools in turn, one per step, then answer.
  const directives = [
    ...userText.matchAll(/call ([a-z_]+) (\{.*?\})(?=\s*(?:;;|$))/gs),
  ]
  const lastUser = messages.map((message) => message.role).lastIndexOf("user")
  const done = messages
    .slice(lastUser + 1)
    .filter((message) => message.role === "tool").length
  if (directives.length > 0 && done < directives.length) {
    const [, name, template] = directives[done]
    // `$JOB`: the job that the turn's last job_start started.
    const started = messages
      .slice(lastUser + 1)
      .filter((message) => message.role === "tool")
      .map((message) =>
        typeof message.content === "string"
          ? message.content
          : JSON.stringify(message.content ?? "")
      )
      .flatMap((text) => [...text.matchAll(/\b(j[a-z0-9]{8,})\b/g)])
      .map((match) => match[1])
    const json = template.replaceAll("$JOB", started.at(-1) ?? "")
    await sleep(200)
    write(
      chunk(id, {
        tool_calls: [
          {
            index: 0,
            id: `call_${Date.now()}`,
            type: "function",
            function: { name, arguments: json },
          },
        ],
      })
    )
    write(chunk(id, {}, "tool_calls"))
    write("data: [DONE]\n\n")
    response.end()
    return
  }

  // "steps" makes a turn of tool steps (bash sleep 2; 6 with "slow"; "5
  // steps" for five), so a steer has tool boundaries to go in at, and the
  // queue has time to fill.
  const stepCount = Number(/(\d+) (?:slow )?steps/i.exec(userText)?.[1] ?? 3)
  if (/\bsteps\b/i.test(userText) && done < stepCount) {
    await sleep(150)
    write(
      chunk(id, {
        tool_calls: [
          {
            index: 0,
            id: `call_${Date.now()}`,
            type: "function",
            function: {
              name: "bash",
              arguments: JSON.stringify({
                command: `sleep ${slow ? 6 : 2} && echo step ${done + 1}`,
              }),
            },
          },
        ],
      })
    )
    write(chunk(id, {}, "tool_calls"))
    write("data: [DONE]\n\n")
    response.end()
    return
  }

  const ask = /\bask\b/i.test(userText)
  // Asked in this turn (after the last user message), so a later prompt
  // with "ask" asks again.
  const lastUserIndex = messages.findLastIndex(
    (message) => message.role === "user"
  )
  const asked = messages
    .slice(lastUserIndex + 1)
    .some((message) =>
      (message.tool_calls ?? []).some(
        (call) => call.function?.name === "ask_user"
      )
    )
  if (ask && !asked) {
    const kind = /multi/i.test(userText)
      ? "multi"
      : /confirm/i.test(userText)
        ? "confirm"
        : /form/i.test(userText)
          ? "form"
          : /text/i.test(userText)
            ? "text"
            : "choice"
    const args = {
      question: "Which **database** should the app use?",
      kind,
      ...(kind === "choice" || kind === "multi"
        ? {
            options: [
              { label: "SQLite", description: "One file, no server" },
              { label: "Postgres", description: "A server, more features" },
              { label: "None", description: "Keep the data in memory" },
            ],
            allow_other: true,
          }
        : {}),
      ...(kind === "form"
        ? {
            fields: [
              { name: "name", label: "Project name", required: true },
              { name: "port", label: "Port", type: "number" },
              { name: "tests", label: "Add tests", type: "boolean" },
              {
                name: "db",
                label: "Database",
                type: "select",
                options: ["SQLite", "Postgres"],
              },
            ],
          }
        : {}),
    }
    write(
      chunk(id, {
        tool_calls: [
          {
            index: 0,
            id: `call_${Date.now()}`,
            type: "function",
            function: { name: "ask_user", arguments: JSON.stringify(args) },
          },
        ],
      })
    )
    write(chunk(id, {}, "tool_calls"))
  } else if (last.role === "user" && !/no tools/i.test(userText)) {
    await sleep(300)
    write(
      chunk(id, {
        tool_calls: [
          {
            index: 0,
            id: `call_${Date.now()}`,
            type: "function",
            function: {
              name: "bash",
              arguments: JSON.stringify({ command: "ls -la" }),
            },
          },
        ],
      })
    )
    write(chunk(id, {}, "tool_calls"))
  } else {
    const say = /\bsay:\s*([\s\S]+)$/i.exec(userText)?.[1]
    const answer = say
      ? say
      : /\bgiant\b/i.test(userText)
        ? GIANT
        : /code samples/i.test(userText)
          ? CODE_SAMPLES
          : /\btables\b/i.test(userText)
            ? TABLES
            : /\bshort\b/i.test(userText)
              ? "Done."
              : /diagram/i.test(userText)
                ? `${ANSWER}${DIAGRAM}`
                : ANSWER
    // "endless": the answer 30 times, a word each 120 ms (about 10
    // minutes), to open an agent while it streams.
    const endless = /\bendless\b/i.test(userText)
    // "long": the answer 100 times (about 2,000 lines), a word each
    // millisecond, to measure the app while a long reply streams.
    const long = /\b(long|giant)\b/i.test(userText)
    const words = (
      endless || (long && !/\bgiant\b/i.test(userText))
        ? Array(endless ? 30 : 100)
            .fill(answer)
            .join("\n\n")
        : answer
    ).split(/(?<=\s)/)
    for (const word of words) {
      if (closed) break
      write(chunk(id, { content: word }))
      await sleep(endless ? 120 : long ? 1 : slow ? 400 : 25)
    }
    write(chunk(id, {}, "stop"))
  }
  write(
    `data: ${JSON.stringify({
      id,
      object: "chat.completion.chunk",
      choices: [],
      usage: { prompt_tokens: 1200, completion_tokens: 80, total_tokens: 1280 },
    })}\n\n`
  )
  write("data: [DONE]\n\n")
  response.end()
}

const model = createServer((request, response) => {
  if (request.method === "POST" && request.url?.endsWith("/chat/completions")) {
    answer(request, response).catch((error) => {
      console.error("[fake model]", error)
      response.end()
    })
    return
  }
  if (request.url?.endsWith("/models")) {
    response.writeHead(200, { "content-type": "application/json" })
    response.end(JSON.stringify({ data: [{ id: "fake", object: "model" }] }))
    return
  }
  response.writeHead(404)
  response.end()
})
await new Promise((done) => model.listen(0, "127.0.0.1", done))
const modelPort = model.address().port

// ---------------------------------------------------------------------------
// Folders

const root = realpathSync(
  reuse ? resolve(reuse) : mkdtempSync(join(tmpdir(), "smith-ios-swift-"))
)
const dataDir = join(root, "data")
const agentDir = join(root, "agent")
mkdirSync(dataDir, { recursive: true })
mkdirSync(agentDir, { recursive: true })
writeFileSync(
  join(agentDir, "models.json"),
  JSON.stringify(
    {
      providers: {
        fake: {
          name: "Fake",
          baseUrl: `http://127.0.0.1:${modelPort}/v1`,
          api: "openai-completions",
          apiKey: "fake",
          models: [
            {
              id: "fake",
              name: "Claude Opus 5.5",
              reasoning: true,
              input: ["text", "image"],
              contextWindow: 128000,
              maxTokens: 4096,
            },
            // A second model, so that a model change can be tried. The names share
            // "Claude ", which the app leaves out (as on the web).
            {
              id: "fake-fast",
              name: "Claude Sonnet 5",
              reasoning: true,
              input: ["text", "image"],
              contextWindow: 128000,
              maxTokens: 4096,
            },
          ],
        },
      },
    },
    null,
    2
  )
)
writeFileSync(
  join(agentDir, "settings.json"),
  JSON.stringify({ defaultProvider: "fake", defaultModel: "fake" }, null, 2)
)
const projects = ["smith-demo", "website"].map((name) => {
  const dir = join(root, "projects", name)
  if (reuse) return dir
  mkdirSync(join(dir, "src"), { recursive: true })
  writeFileSync(join(dir, "README.md"), `# ${name}\n\nA demo project.\n`)
  writeFileSync(join(dir, "src/index.ts"), "export const answer = 42\n")
  if (name === "smith-demo") makeRepository(dir)
  return dir
})

/** A small Git history and work-tree changes, for the Changes tab. */
function makeRepository(dir) {
  const git = (args, env = {}) =>
    execFileSync("git", args, {
      cwd: dir,
      env: { ...process.env, ...env },
      stdio: "pipe",
    })
  const commit = (message, author, daysAgo) => {
    const date = new Date(Date.now() - daysAgo * 86_400_000).toISOString()
    git(["add", "-A"])
    git(["commit", "-q", "-m", message, "--author", author], {
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_DATE: date,
    })
  }
  const greet = (changed) =>
    Array.from({ length: 60 }, (_, index) => {
      const n = index + 1
      if (changed && n === 5)
        return "export function greet(name: string, loud = false) {"
      if (changed && n === 50)
        return "  return loud ? text.toUpperCase() : text"
      if (n === 5) return "export function greet(name: string) {"
      return `  // line ${n} of the greeting module`
    }).join("\n") + "\n"
  git(["init", "-q", "-b", "main"])
  git(["config", "user.name", "Fake Smith"])
  git(["config", "user.email", "fake@example.com"])
  commit(
    "Start the demo project",
    "Ali Abbas <48610822+alivault@users.noreply.github.com>",
    30
  )
  writeFileSync(join(dir, "src/greet.ts"), greet(false))
  commit(
    "Add greet()\n\nA greeting module with one function, for the tests.",
    "Jane Doe <jane@example.com>",
    3
  )
  // A bare remote: `origin` has the first two commits, a branch, and one
  // commit of its own, so the branch is 1 ahead and 1 behind (Push, Pull,
  // and Force Push in the Changes tab).
  const remote = join(root, "remotes", "smith-demo.git")
  mkdirSync(remote, { recursive: true })
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote])
  git(["remote", "add", "origin", remote])
  git(["push", "-q", "-u", "origin", "main"])
  git(["branch", "feature/loud"])
  git(["push", "-q", "origin", "feature/loud"])
  const other = join(root, "remotes", "other-clone")
  execFileSync("git", ["clone", "-q", remote, other])
  writeFileSync(join(other, "CHANGELOG.md"), "# Changelog\n\n- greet()\n")
  const otherGit = (args) =>
    execFileSync("git", args, { cwd: other, stdio: "pipe" })
  otherGit([
    "-c",
    "user.name=Jane Doe",
    "-c",
    "user.email=jane@example.com",
    "add",
    "-A",
  ])
  otherGit([
    "-c",
    "user.name=Jane Doe",
    "-c",
    "user.email=jane@example.com",
    "commit",
    "-q",
    "-m",
    "Start the changelog",
  ])
  otherGit(["push", "-q", "origin", "main"])
  git(["fetch", "-q", "origin"])
  writeFileSync(
    join(dir, "src/index.ts"),
    'export const answer = 42\nexport { greet } from "./greet"\n'
  )
  commit(
    "Export greet from the index",
    "Ali Abbas <48610822+alivault@users.noreply.github.com>",
    0.1
  )
  // The work tree: staged, not staged (two places), and untracked.
  writeFileSync(
    join(dir, "README.md"),
    `# ${"smith-demo"}\n\nA demo project with a greeting.\n`
  )
  git(["add", "README.md"])
  writeFileSync(join(dir, "src/greet.ts"), greet(true))
  writeFileSync(join(dir, "NOTES.md"), "# Notes\n\n- Try the Changes tab.\n")
}

// ---------------------------------------------------------------------------
// Smith

// The "Tool tour" agent: one finished call of each tool that the clients
// draw in their own way (`fake-tools.mjs`), imported before Smith starts.
if (seed) {
  const sessions = join(root, "pi-sessions")
  mkdirSync(sessions, { recursive: true })
  writeToolTour(sessions, projects[0])
  execFileSync(
    process.execPath,
    [smithBin, "import-pi", "--data-dir", dataDir, "--source-dir", sessions],
    {
      stdio: ["ignore", "ignore", "inherit"],
      env: {
        ...process.env,
        PI_CODING_AGENT_DIR: agentDir,
        SMITH_HOME: dataDir,
      },
    }
  )
}

/** The exit code that asks a launcher to start Smith again. */
const RESTART_EXIT_CODE = 75
let smith
function startSmith() {
  smith = spawn(
    process.execPath,
    [
      smithBin,
      "serve",
      "--port",
      String(port),
      "--host",
      host,
      "--data-dir",
      dataDir,
      "--no-open",
      "--no-pty-host",
    ],
    {
      stdio: ["ignore", "inherit", "inherit"],
      env: {
        ...process.env,
        PI_CODING_AGENT_DIR: agentDir,
        SMITH_HOME: dataDir,
        SMITH_SUPERVISED: "1",
      },
    }
  )
  smith.on("exit", (code) => {
    if (code === RESTART_EXIT_CODE) {
      console.log("[fake-smith] Smith restarts")
      startSmith()
      return
    }
    console.log(`[fake-smith] Smith exited with ${code}`)
    process.exit(code ?? 0)
  })
}
startSmith()
const stop = () => {
  smith.kill("SIGTERM")
  model.close()
  setTimeout(() => process.exit(0), 500)
}
process.on("SIGINT", stop)
process.on("SIGTERM", stop)

const url = `http://127.0.0.1:${port}`
for (let attempt = 0; attempt < 120; attempt += 1) {
  const ok = await fetch(`${url}/api/system/health`)
    .then((response) => response.ok)
    .catch(() => false)
  if (ok) break
  await sleep(500)
}

async function post(path, body) {
  const response = await fetch(`${url}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  return response.json()
}

async function waitIdle() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const index = await fetch(
      `${url}/api/project-agents-indexes?${projects.map((p) => `project=${encodeURIComponent(p)}`).join("&")}`
    ).then((response) => response.json())
    const busy = Object.values(index.projectIndexes ?? {}).some((project) =>
      project.agents.some((agent) => agent.streaming)
    )
    if (!busy) return
    await sleep(250)
  }
}

if (seed) {
  const prompts = [
    [projects[0], "Explain the layout of this project"],
    [projects[0], "Think about how to add a test for greet()"],
    [projects[1], "Summarize the README"],
  ]
  for (const [cwd, message] of prompts) {
    const context = `seed-${Math.random().toString(36).slice(2)}`
    const key = `draft:${cwd}`
    await post(`/api/agent/new?context=${context}`, { cwd })
    await post(
      `/api/prompt?context=${context}&agentKey=${encodeURIComponent(key)}`,
      { message, draftCwd: cwd }
    )
    await waitIdle()
  }
  // A long conversation (30 turns), to test how an agent opens.
  {
    const cwd = projects[0]
    const context = `seed-${Math.random().toString(36).slice(2)}`
    await post(`/api/agent/new?context=${context}`, { cwd })
    const first = await post(
      `/api/prompt?context=${context}&agentKey=${encodeURIComponent(`draft:${cwd}`)}`,
      { message: "Long conversation, part 1", draftCwd: cwd }
    )
    await waitIdle()
    for (let part = 2; part <= 30; part += 1) {
      await post(
        `/api/prompt?context=${context}&agent=${encodeURIComponent(first.agentPath)}`,
        { message: `Long conversation, part ${part}` }
      )
      await waitIdle()
    }
  }
}

console.log(`
[fake-smith] Smith:    ${url}
[fake-smith] root:     ${root}
[fake-smith] data:     ${dataDir}
[fake-smith] projects: ${projects.join(", ")}
[fake-smith] ready`)
