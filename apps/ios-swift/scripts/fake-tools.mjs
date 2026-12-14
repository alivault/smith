/**
 * The "Tool tour" agent of the fake Smith: one finished call of each tool
 * that the web draws in its own way, with results in the shapes that the
 * tools record (see the web's `registerToolRenderer` calls), and some in
 * their error state. Smith's tools today make only some of these calls
 * (`show`, `run_tests`, the git, GitHub and LSP tools, and the preview
 * tools are in older transcripts), so the fake writes a Pi session file
 * and `smith import-pi` imports it before Smith starts.
 *
 * Calls that run (an interactive job, a subagent at work, a question)
 * come from live prompts instead: see the header of `fake-smith.mjs`.
 */
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { deflateSync } from "node:zlib"

/** A small PNG: a page with a header bar and three lines, in `rgb`. */
export function demoPng(width = 320, height = 200, rgb = [234, 88, 12]) {
  const rows = []
  for (let y = 0; y < height; y += 1) {
    const row = [0]
    for (let x = 0; x < width; x += 1) {
      const bar = y < 28
      const line =
        [60, 90, 120].includes(Math.floor(y / 6) * 6) &&
        x > 20 &&
        x < width - 60
      const color = bar ? rgb : line ? [180, 180, 186] : [250, 250, 250]
      row.push(...color)
    }
    rows.push(Buffer.from(row))
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (buffer) => {
    let c = 0xffffffff
    for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type), data])
    const sum = Buffer.alloc(4)
    sum.writeUInt32BE(crc(body))
    return Buffer.concat([length, body, sum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]).toString("base64")
}

const PATCH = `diff --git a/src/greet.ts b/src/greet.ts
--- a/src/greet.ts
+++ b/src/greet.ts
@@ -1,3 +1,4 @@
-export function greet(name: string) {
-  return \`Hi, \${name}\`
+export function greet(name: string, excited = false) {
+  const text = \`Hello, \${name}\`
+  return excited ? \`\${text}!\` : text
 }`

/**
 * The turns of the tour: a prompt, then calls as
 * `[tool, args, { output, details, isError, image }]`.
 */
export function toolTour(cwd) {
  const plan = [
    { id: "1", text: "Read the request handlers", status: "done" },
    {
      id: "2",
      text: "Map each error to a plain message",
      status: "active",
      note: "401, 404, 500, timeout, cut connection",
    },
    {
      id: "3",
      text: "Keep the user's text on a failed send",
      status: "pending",
    },
    {
      id: "4",
      text: "Add a Try Again button",
      status: "blocked",
      note: "Needs the design",
    },
  ]
  return [
    {
      prompt: "Tool tour: the plan, jobs and agents",
      calls: [
        [
          "todo",
          { op: "set", items: plan.map(({ text }) => ({ text })) },
          { output: "Plan: 1 of 4 done.", details: { items: plan } },
        ],
        [
          "todo",
          { op: "clear", scope: "all" },
          { output: "The plan is empty.", details: { items: [] } },
        ],
        [
          "todo",
          { op: "update", id: "9" },
          { output: "No plan item 9.", isError: true },
        ],
        [
          "job_start",
          { command: "pnpm dev --port 5173", name: "dev server" },
          {
            output:
              "Started job jq3k9x2ab (dev server). It runs in the background.",
            details: { id: "jq3k9x2ab" },
          },
        ],
        [
          "job_start",
          { command: "pnpm build", name: "build", wait_on_exit: true },
          { output: "The folder /missing does not exist.", isError: true },
        ],
        [
          "job_status",
          { id: "jq3k9x2ab" },
          { output: "jq3k9x2ab dev server: running (12s)" },
        ],
        ["job_output", {}, { output: "No jobs." }],
        ["job_stop", { id: "jq3k9x2ab" }, { output: "Stopped jq3k9x2ab." }],
        [
          "agents",
          {
            action: "send",
            id: "s5647",
            message: "Please also check the iPad layout.",
          },
          { output: "Sent to s5647." },
        ],
        [
          "agents",
          { action: "wait", ids: ["s5647", "s5663"], any: true },
          { output: "s5647 answered: Done." },
        ],
        [
          "agents",
          { action: "list", scope: "project" },
          {
            output:
              "s5647 GA audit: UI walk (done)\ns5663 GA audit: API errors (working)",
          },
        ],
        [
          "agents",
          { action: "unsend", id: "s5647", item: "pending:3" },
          {
            output: "Took the message out of the queue.",
            details: { removed: "Stop after the first screen." },
          },
        ],
        [
          "agents",
          { action: "read", id: "s9999" },
          { output: "No agent s9999.", isError: true },
        ],
        [
          "spawn_subagent",
          {
            name: "Refused helper",
            goal: "Edit the files in a folder that does not exist.",
            cwd: "/nonexistent/folder",
          },
          {
            output: "The folder /nonexistent/folder does not exist.",
            isError: true,
          },
        ],
        [
          "open_file",
          { path: "src/greet.ts", line: 1, note: "The greeting" },
          {
            output: "Opened src/greet.ts:1.",
            details: {
              cwd,
              path: "src/greet.ts",
              line: 1,
              endLine: 3,
              note: "The greeting",
            },
          },
        ],
      ],
      answer: "The plan, the jobs and the agents are set.",
    },
    {
      prompt: "Tool tour: diagrams, charts and tables",
      calls: [
        [
          "show",
          { kind: "mermaid", title: "How a prompt reaches the model" },
          {
            output: "Shown.",
            details: {
              kind: "mermaid",
              title: "How a prompt reaches the model",
              data: "flowchart LR\n  A[Composer] --> B(Server)\n  B --> C{Model}\n  C -->|tool call| D[Tools]\n  D --> B\n  C -->|answer| E[Conversation]",
            },
          },
        ],
        [
          "show",
          { kind: "chart", title: "Runs per day" },
          {
            output: "Shown.",
            details: {
              kind: "chart",
              title: "Runs per day",
              data: {
                $schema: "https://vega.github.io/schema/vega-lite/v5.json",
                data: {
                  values: [
                    ["Mon", 12],
                    ["Tue", 18],
                    ["Wed", 9],
                    ["Thu", 22],
                    ["Fri", 15],
                  ].map(([day, runs]) => ({ day, runs })),
                },
                mark: "bar",
                encoding: {
                  x: { field: "day", type: "ordinal", sort: null },
                  y: { field: "runs", type: "quantitative" },
                },
              },
            },
          },
        ],
        [
          "show",
          { kind: "table", title: "Largest files" },
          {
            output: "Shown.",
            details: {
              kind: "table",
              title: "Largest files",
              data: {
                columns: ["File", "Lines", "Tested"],
                rows: [
                  ["src/server.ts", 1204, true],
                  ["src/greet.ts", 3, true],
                  ["README.md", 12, null],
                ],
              },
            },
          },
        ],
        [
          "show",
          { kind: "markdown" },
          {
            output: "Shown.",
            details: {
              kind: "markdown",
              data: "**Two** things changed:\n\n1. The greeting has an excited form.\n2. The tests cover it.",
            },
          },
        ],
        [
          "show",
          { kind: "diff", title: "The change" },
          {
            output: "Shown.",
            details: { kind: "diff", title: "The change", data: PATCH },
          },
        ],
        [
          "show",
          { kind: "html", title: "A button" },
          {
            output: "Shown.",
            details: {
              kind: "html",
              title: "A button",
              data: "<button style='font:16px system-ui;padding:8px 16px'>Try Again</button>",
            },
          },
        ],
        [
          "show",
          { kind: "mermaid", title: "Broken diagram" },
          {
            output: "Mermaid: Parse error on line 2: expected an arrow.",
            isError: true,
          },
        ],
      ],
      answer: "Here are the diagrams.",
    },
    {
      prompt: "Tool tour: git, GitHub and tests",
      calls: [
        [
          "git_status",
          {},
          {
            output: "On main, 2 ahead.",
            details: {
              branch: "main",
              ahead: 2,
              behind: 0,
              files: [
                { path: "src/greet.ts", index: " ", worktree: "M" },
                { path: "NOTES.md", index: "?", worktree: "?" },
              ],
            },
          },
        ],
        [
          "git_diff",
          { paths: ["src/greet.ts"] },
          { output: PATCH, details: { patch: PATCH, truncated: false } },
        ],
        [
          "git_commit",
          { message: "Add the excited greeting\n\nAnd its tests." },
          { output: "[main 3f2a1c9] Add the excited greeting" },
        ],
        [
          "git_commit",
          { message: "Empty" },
          { output: "nothing to commit, working tree clean", isError: true },
        ],
        [
          "git_log",
          { ref: "main", path: "src" },
          { output: "3f2a1c9 Add the excited greeting\n9b1e0d4 First commit" },
        ],
        [
          "git_branch",
          { create: "feature/greet" },
          { output: "Created feature/greet." },
        ],
        ["git_branch", {}, { output: "* main\n  feature/greet" }],
        [
          "gh_checks",
          { pr: 42 },
          {
            output: "3 passed, 1 failed, 1 pending",
            details: {
              total: 5,
              passed: 3,
              failed: 1,
              pending: 1,
              done: false,
              checks: [
                {
                  name: "check",
                  state: "SUCCESS",
                  bucket: "pass",
                  workflow: "CI",
                  link: "https://github.com/alivault/smith/actions/runs/1",
                },
                {
                  name: "test (macos)",
                  state: "FAILURE",
                  bucket: "fail",
                  workflow: "CI",
                  link: "https://github.com/alivault/smith/actions/runs/2",
                },
                {
                  name: "test (linux)",
                  state: "SUCCESS",
                  bucket: "pass",
                  workflow: "CI",
                },
                {
                  name: "release",
                  state: "PENDING",
                  bucket: "pending",
                  workflow: "Release",
                },
                { name: "CodeQL", state: "SUCCESS", bucket: "pass" },
              ],
            },
          },
        ],
        [
          "gh_checks",
          { pr: 43 },
          {
            output: "gh: To use GitHub CLI, run: gh auth login",
            isError: true,
          },
        ],
        [
          "gh_pr",
          { action: "view", pr: 42 },
          { output: "#42 Add the excited greeting (open)" },
        ],
        [
          "gh_issue",
          { action: "create", title: "Crash on launch" },
          { output: "Created #57." },
        ],
        ["gh_run_log", {}, { output: "The newest run passed." }],
        [
          "run_tests",
          { filter: "greet" },
          {
            output: "PASS 12 passed",
            details: {
              runner: "vitest",
              command: "pnpm exec vp test run greet",
              exitCode: 0,
              passed: 12,
              failed: 0,
              skipped: 1,
              total: 13,
              durationMs: 1840,
              failures: [],
              outputTail: "",
            },
          },
        ],
        [
          "run_tests",
          {},
          {
            output: "FAIL 2 failed",
            isError: true,
            details: {
              runner: "vitest",
              command: "pnpm exec vp test run",
              exitCode: 1,
              passed: 438,
              failed: 2,
              skipped: 0,
              total: 440,
              durationMs: 4210,
              failures: [
                {
                  name: "greet > says hello",
                  file: "src/greet.test.ts",
                  line: 12,
                  message:
                    "AssertionError: expected 'Hi, Ada' to be 'Hello, Ada'\n  - Expected: Hello, Ada\n  + Received: Hi, Ada",
                },
                {
                  name: "greet > is excited",
                  file: "src/greet.test.ts",
                  line: 18,
                  message:
                    "AssertionError: expected 'Hello, Ada' to be 'Hello, Ada!'",
                },
              ],
              outputTail: "",
            },
          },
        ],
      ],
      answer: "Two tests fail; the rest pass.",
    },
    {
      prompt: "Tool tour: language servers, scratchpad and timers",
      calls: [
        [
          "lsp",
          { action: "diagnostics", paths: ["src/greet.ts"] },
          {
            output:
              "1 error\nsrc/greet.ts:2:10 Type 'number' is not assignable to type 'string'.",
          },
        ],
        [
          "lsp",
          {
            action: "definition",
            path: "src/greet.ts",
            line: 1,
            symbol: "greet",
          },
          { output: "src/greet.ts:1:17" },
        ],
        [
          "lsp",
          {
            action: "rename",
            path: "src/greet.ts",
            line: 1,
            symbol: "greet",
            new_name: "welcome",
          },
          { output: "Renamed in 2 files." },
        ],
        [
          "lsp",
          { action: "symbols", query: "greet" },
          { output: "greet (function) src/greet.ts:1" },
        ],
        [
          "lsp_definition",
          { path: "src/greet.ts", line: 1, symbol: "greet" },
          { output: "src/greet.ts:1:17" },
        ],
        ["lsp_diagnostics", {}, { output: "No problems." }],
        [
          "lsp_symbols",
          { query: "Agent", path: "src" },
          { output: "No symbols." },
        ],
        [
          "scratch_put",
          {
            name: "api-notes",
            text: "The server answers 401 when the token is old.",
          },
          { output: "Saved x7.", details: { id: "x7", name: "api-notes" } },
        ],
        [
          "scratch_get",
          { id: "x7", grep: "401" },
          { output: "The server answers 401 when the token is old." },
        ],
        [
          "schedule",
          { in: "10m", label: "Check the deploy" },
          { output: "Timer t1 in 10 minutes." },
        ],
        [
          "schedule",
          { every: "1h", message: "Look at the queue" },
          { output: "Timer t2 every hour." },
        ],
        [
          "schedule",
          { cron: "0 9 * * 1", label: "Weekly report" },
          { output: "Timer t3 at 9:00 each Monday." },
        ],
        [
          "schedule",
          {
            action: "watch",
            check: {
              type: "url",
              url: "https://example.com/health",
              until: "status",
            },
          },
          { output: "Watch t4." },
        ],
        [
          "schedule",
          { action: "cancel", id: "t3" },
          { output: "Cancelled t3." },
        ],
        [
          "watch",
          { kind: "command", command: "gh pr checks 42", until: "success" },
          { output: "Watch w1 checks every 30s." },
        ],
        [
          "watch",
          { kind: "pr_checks", pr: "42", until: "done" },
          { output: "Watch w2." },
        ],
        ["watch", { action: "list" }, { output: "w1, w2" }],
        [
          "watch",
          { kind: "url", url: "https://example.com", until: "maybe" },
          {
            output: "until must be one of: status, match, change.",
            isError: true,
          },
        ],
        ["notify", { title: "Deploy finished" }, { output: "Sent." }],
      ],
      answer: "The checks run.",
    },
    {
      prompt: "Tool tour: the browser and the preview",
      calls: [
        [
          "browser",
          { action: "open", url: "https://example.com" },
          { output: "Opened https://example.com (Example Domain)." },
        ],
        [
          "browser",
          { action: "screenshot" },
          {
            output: "Screenshot of Example Domain.",
            details: { title: "Example Domain" },
            image: demoPng(320, 200, [37, 99, 235]),
          },
        ],
        ["browser", { action: "click", ref: 12 }, { output: "Clicked [12]." }],
        [
          "browser",
          { action: "type", selector: "#search", value: "smith" },
          { output: "Typed." },
        ],
        ["browser", { action: "eval" }, { output: "42" }],
        [
          "browser",
          { action: "switch_tab", id: "t2" },
          { output: "Switched to t2." },
        ],
        [
          "browser",
          { action: "handoff", text: "Log in to GitHub, then press Done." },
          {
            output: "The user answered: Done",
            details: { questionId: "q-handoff-1", status: "answered" },
          },
        ],
        [
          "browser",
          { action: "open", url: "https://localhost:1" },
          { output: "net::ERR_CONNECTION_REFUSED", isError: true },
        ],
        ["browser_open", { url: "https://example.org" }, { output: "Opened." }],
        [
          "browser_act",
          { action: "click", text: "More information" },
          { output: "Clicked." },
        ],
        [
          "browser_screenshot",
          {},
          {
            output: "Screenshot.",
            details: { title: "Example Domain" },
            image: demoPng(320, 200, [22, 163, 74]),
          },
        ],
        ["preview_url", { port: 5173 }, { output: "http://localhost:5173/" }],
        [
          "preview",
          { action: "screenshot" },
          {
            output: "Screenshot of the preview.",
            details: { title: "Smith demo" },
            image: demoPng(320, 200, [234, 88, 12]),
          },
        ],
        [
          "preview_screenshot",
          {},
          {
            output: "Screenshot.",
            details: { title: "Smith demo" },
            image: demoPng(240, 160, [124, 58, 237]),
          },
        ],
      ],
      answer: "The page works.",
    },
  ]
}

/** Write the tour as a Pi session file (version 3) in `dir`. */
export function writeToolTour(dir, cwd) {
  let time = Date.now() - 60 * 60 * 1000
  const stamp = () => {
    time += 1500
    return new Date(time).toISOString()
  }
  let n = 0
  let parent = null
  const lines = [
    {
      type: "session",
      version: 3,
      id: "fake-tool-tour",
      timestamp: stamp(),
      cwd,
    },
  ]
  const usage = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  }
  const add = (message) => {
    n += 1
    const id = `e${n}`
    const timestamp = stamp()
    lines.push({
      type: "message",
      id,
      parentId: parent,
      timestamp,
      message: { ...message, timestamp: time },
    })
    parent = id
  }
  const assistant = (content, stopReason) =>
    add({
      role: "assistant",
      content,
      api: "openai-completions",
      provider: "fake",
      model: "fake",
      usage,
      stopReason,
    })
  for (const turn of toolTour(cwd)) {
    add({ role: "user", content: turn.prompt })
    for (const [index, [name, args, result]] of turn.calls.entries()) {
      const callId = `call_${n}_${index}`
      assistant(
        [{ type: "toolCall", id: callId, name, arguments: args }],
        "toolUse"
      )
      const content = [{ type: "text", text: result.output }]
      if (result.image)
        content.push({
          type: "image",
          data: result.image,
          mimeType: "image/png",
        })
      add({
        role: "toolResult",
        toolCallId: callId,
        toolName: name,
        content,
        ...(result.details ? { details: result.details } : {}),
        isError: result.isError === true,
      })
    }
    assistant([{ type: "text", text: turn.answer }], "stop")
  }
  lines.push({
    type: "session_info",
    id: `e${n + 1}`,
    parentId: parent,
    timestamp: stamp(),
    name: "Tool tour",
  })
  writeFileSync(
    join(dir, "tool-tour.jsonl"),
    lines.map((line) => JSON.stringify(line)).join("\n") + "\n"
  )
}
