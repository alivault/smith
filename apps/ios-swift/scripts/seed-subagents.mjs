#!/usr/bin/env node
const [server, project] = process.argv.slice(2)
if (!server || !project) {
  console.error("Usage: seed-subagents.mjs <server> <project folder>")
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

async function agents() {
  const index = await fetch(
    `${server}/api/project-agents-indexes?project=${encodeURIComponent(project)}`
  ).then((response) => response.json())
  return Object.values(index.projectIndexes ?? {}).flatMap(
    (entry) => entry.agents
  )
}

function hide(json) {
  return json
    .replaceAll("slow", "\\u0073low")
    .replaceAll("steps", "st\\u0065ps")
    .replaceAll(" ask ", " \\u0061sk ")
}

function spawn(args) {
  return `call spawn_subagent ${hide(JSON.stringify(args))}`
}

async function start(message, name) {
  const context = `seed-${Math.random().toString(36).slice(2)}`
  await post(`/api/agent/new?context=${context}`, { cwd: project })
  const result = await post(
    `/api/prompt?context=${context}&agentKey=${encodeURIComponent(`draft:${project}`)}`,
    { message, draftCwd: project }
  )
  await post("/api/agent/rename", { path: result.agentPath, name })
  return result.agentPath
}

async function waitFor(check, what, seconds = 60) {
  for (let attempt = 0; attempt < seconds * 4; attempt += 1) {
    const all = await agents()
    const found = check(all)
    if (found) return found
    await sleep(250)
  }
  throw new Error(`Timed out: ${what}`)
}

const parent = await start(
  `Plan, short: ${[
    spawn({
      goal: spawn({
        goal: "Lint the code: 400 slow steps, short",
        name: "Lint the code",
      }),
      name: "Run the tests",
      add: ["spawn_subagent"],
    }),
    spawn({
      goal: "Pick the docs to update: ask confirm",
      name: "Review the docs",
      add: ["ask_user"],
    }),
    spawn({
      goal: "Summarize the changes, short, no tools",
      name: "Summarize the changes",
    }),
  ].join(";;")}`,
  "Plan the release"
)
const parentId = parent.replace(/^smith:/, "")
await waitFor(
  (all) => all.some((agent) => agent.title === "Lint the code"),
  "the subagent of a subagent"
)
await waitFor(
  (all) =>
    all.some((agent) => agent.title === "Review the docs" && agent.needsInput),
  "the question"
)

const old = await start(
  `Try it, short: ${spawn({ goal: "Try the old API, short, no tools", name: "Try the old API" })}`,
  "Old experiment"
)
await waitFor(
  (all) =>
    all.some((agent) => agent.title === "Try the old API" && !agent.streaming),
  "the old subagent"
)
await waitFor(
  (all) => all.find((agent) => agent.path === old && !agent.streaming),
  "the old parent to finish"
)
await sleep(1500)
await waitFor(
  (all) => all.find((agent) => agent.path === old && !agent.streaming),
  "the old parent to finish its report"
)
await post("/api/agents/delete", { paths: [old] })
console.log(`parent=${parent} parentId=${parentId}`)
