#!/usr/bin/env node
/**
 * Make three agents in a fake Smith (scripts/fake-smith.mjs) for the
 * history, code block, and Agent panel checks:
 *
 * - "Long history": 160 short turns (320 items), more than the server's
 *   window, so the app loads earlier messages.
 * - "Code samples": one answer with a code block in each language.
 * - "Release plan": a plan, a running job that prints a line each second, a
 *   finished job, a timer, a watch, and a subagent.
 *
 *   node scripts/seed-extras.mjs http://127.0.0.1:3263 <project folder>
 *
 * It prints the agent paths as `TEST_RUNNER_*` lines for the UI tests.
 */
const [server, project] = process.argv.slice(2)
if (!server || !project) {
  console.error("Usage: seed-extras.mjs <server> <project folder>")
  process.exit(1)
}
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

async function post(path, body) {
  const response = await fetch(`${server}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  return response.json()
}

async function agent(path) {
  const index = await fetch(
    `${server}/api/project-agents-indexes?project=${encodeURIComponent(project)}`
  ).then((response) => response.json())
  return Object.values(index.projectIndexes ?? {})
    .flatMap((entry) => entry.agents)
    .find((entry) => entry.path === path)
}

async function waitIdle(path) {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    await sleep(100)
    const entry = await agent(path)
    if (entry && !entry.streaming) return
  }
  throw new Error(`Timed out: ${path}`)
}

async function start(message, name) {
  const context = `seed-${Math.random().toString(36).slice(2)}`
  await post(`/api/agent/new?context=${context}`, { cwd: project })
  const result = await post(
    `/api/prompt?context=${context}&agentKey=${encodeURIComponent(`draft:${project}`)}`,
    { message, draftCwd: project }
  )
  await post("/api/agent/rename", { path: result.agentPath, name })
  return { path: result.agentPath, context }
}

async function prompt({ path, context }, message) {
  await post(
    `/api/prompt?context=${context}&agent=${encodeURIComponent(path)}`,
    { message }
  )
}

// Long history.
const history = await start(
  "History message 1, short, no tools",
  "Long history"
)
await waitIdle(history.path)
for (let part = 2; part <= 160; part += 1) {
  await prompt(history, `History message ${part}, short, no tools`)
  await waitIdle(history.path)
}

// Code samples.
const code = await start("Show code samples, no tools", "Code samples")
await waitIdle(code.path)

// The Agent panel. Timers and watches are deferred tools: load them first.
const plan = await start(
  [
    "Set up the release:",
    [
      'call todo {"op":"set","items":[{"text":"Read the release notes","status":"done"},{"text":"Build the app","status":"active","note":"npm run build"},{"text":"Run the tests","status":"pending"},{"text":"Publish","status":"blocked","note":"Waits for CI"}]}',
      'call job_start {"command":"for i in $(seq 1 3600); do echo \\"[build] compiled module $i\\"; sleep 1; done","name":"Build"}',
      'call job_start {"command":"echo lint ok","name":"Lint","notify_on_exit":false}',
      'call load_tools {"names":["schedule","watch"]}',
      'call schedule {"in":"2h","message":"Check the deploy","label":"Check the deploy"}',
      'call watch {"kind":"file","path":"dist/done.txt","until":"exists","message":"The build is done"}',
      'call spawn_subagent {"goal":"Review the docs, no tools","name":"Review the docs"}',
    ].join(";;"),
  ].join(" "),
  "Release plan"
)
await waitIdle(plan.path)

console.log(`TEST_RUNNER_HISTORY_AGENT=${history.path}`)
console.log(`TEST_RUNNER_CODE_AGENT=${code.path}`)
console.log(`TEST_RUNNER_PANEL_AGENT=${plan.path}`)
