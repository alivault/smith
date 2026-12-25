// `smith-next import`: projects and agents of Smith on this device, with their
// conversations. It can run again: what is there already is left alone.
import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { homedir } from "node:os"
import { basename, join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { conversation, copyDatabase, openCopy, readSmith } from "./smith.mjs"

export const importUsage = `  import [--from PATH] [--all] [--dry-run] [--dir PATH]
                           Bring projects and agents over from Smith (default: ~/.smith).
                           Smith is only read. --all adds projects that are not in its sidebar`

export function importArgs(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      from: { type: "string" },
      dir: { type: "string" },
      all: { type: "boolean" },
      "dry-run": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  })
  if (
    values.help ||
    positionals.length ||
    values.from?.trim() === "" ||
    values.dir?.trim() === ""
  )
    return null
  const dir = resolve(values.dir ?? join(homedir(), ".smith-next"))
  return {
    action: "smith-import",
    dir,
    argv: ["smith-import", "--dir", dir],
    from: resolve(values.from ?? join(homedir(), ".smith")),
    all: values.all === true,
    dry: values["dry-run"] === true,
  }
}

/** Which agents come, by project: Smith's order, then the newest first. */
export function plan({ projects, agents }, { all, exists = existsSync }) {
  const folders = [...projects]
  if (all)
    for (const { project } of agents)
      if (!folders.includes(project)) folders.push(project)
  const missing = folders.filter((folder) => !exists(folder))
  const chosen = folders
    .filter((folder) => !missing.includes(folder))
    .map((folder) => ({
      folder,
      agents: agents
        .filter((agent) => agent.project === folder)
        // What is worked on comes first. The archive lists what came last on top.
        .sort(
          (a, b) =>
            a.archived - b.archived || (a.archived ? a.at - b.at : b.at - a.at)
        ),
    }))
  const taken = chosen.reduce((sum, { agents }) => sum + agents.length, 0)
  return { chosen, missing, left: agents.length - taken }
}

const isTurn = ({ kind, model }) =>
  kind === "said" ||
  (kind === "pi.assistant" &&
    model[0].stopReason === "stop" &&
    !model[0].content.some(({ type }) => type === "toolCall"))

async function call(cli, request, payload) {
  const child = spawn(process.execPath, [cli, ...request.argv], {
    stdio: ["pipe", "pipe", "pipe"],
  })
  let out = ""
  let error = ""
  child.stdout.setEncoding("utf8").on("data", (text) => (out += text))
  child.stderr.setEncoding("utf8").on("data", (text) => (error += text))
  child.stdin.on("error", () => {})
  child.stdin.end(JSON.stringify(payload))
  const [code] = await once(child, "close")
  if (code !== 0) throw new Error(error.trim() || "Smith Next didn't answer")
  return JSON.parse(out)
}

function saved(file) {
  if (!existsSync(file)) return { agents: {} }
  const value = JSON.parse(readFileSync(file, "utf8"))
  if (value?.format !== "smith-import-v1")
    throw new Error(`Not a Smith import record: ${file}`)
  return value
}

export async function importSmith(cli, request, log = console.log) {
  const { from, dir } = request
  const source = join(from, "smith.sqlite")
  if (!existsSync(source) || !existsSync(join(from, "sidebar.json")))
    throw new Error(`No Smith data in ${from}`)
  const file = join(dir, "smith-import.json")
  const done = saved(file)
  // Asked first: a copy for a server that doesn't run is wasted.
  const { present } = await call(cli, request, {
    action: "present",
    workspaces: Object.values(done.agents),
  })
  const there = new Set(present)
  const { projects } = await call(
    cli,
    { argv: ["smith-control", "--dir", dir] },
    { action: "projects" }
  )
  const work = join(dir, "smith-import")
  // Of a run that was stopped. Nothing else writes here.
  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { mode: 0o700 })
  let db
  try {
    const copy = join(work, "copy.sqlite")
    log("Copying Smith's data. Smith can keep running.")
    await copyDatabase(source, copy)
    db = openCopy(copy)
    const { chosen, missing, left } = plan(readSmith(db, from), request)
    const save = () => {
      const next = `${file}.${randomUUID()}`
      writeFileSync(
        next,
        JSON.stringify({ ...done, format: "smith-import-v1" }),
        { mode: 0o600 }
      )
      renameSync(next, file)
    }
    let brought = 0
    let kept = 0
    const failed = []
    const ids = []
    for (const { folder, agents } of chosen) {
      const waiting = agents.filter(({ id }) => !there.has(done.agents[id]))
      const live = waiting.filter((agent) => !agent.archived).length
      kept += agents.length - waiting.length
      log(
        `${folder}: ${live} agents, ${waiting.length - live} archived` +
          (agents.length > waiting.length
            ? `, ${agents.length - waiting.length} here already`
            : "")
      )
      // All here, and maybe in the archive with their project.
      if (request.dry) continue
      const { workspace } = await call(cli, request, {
        action: "project",
        folder,
        name: basename(folder).slice(0, 100) || folder,
        lookupOnly: agents.length > 0 && !waiting.length,
        known: projects.map(({ id }) => id),
      })
      if (workspace) ids.push(workspace)
      for (const agent of waiting) {
        const stage = randomUUID()
        const path = join(work, stage)
        try {
          const out = createWriteStream(path, { mode: 0o600 })
          let count = 0
          let turn = 0
          for (const entry of conversation(db, agent.id)) {
            count++
            if (isTurn(entry)) turn = count
            if (!out.write(`${JSON.stringify(entry)}\n`))
              await once(out, "drain")
          }
          out.end()
          await once(out, "close")
          if (!count) continue
          const made = await call(cli, request, {
            action: "agent",
            workspace,
            file: stage,
            name: agent.name.replace(/\s+/g, " ").slice(0, 100),
            folder: agent.folder,
            ...(agent.model ? { model: agent.model } : {}),
            ...(agent.thinking ? { thinking: agent.thinking } : {}),
            archived: agent.archived,
            turn,
            at: agent.at,
            todos: agent.todos,
          })
          done.agents[agent.id] = made.workspace
          save()
          brought++
          if (brought % 25 === 0) log(`  ${brought} agents so far`)
        } catch (error) {
          failed.push(`s${agent.id} ${agent.name}: ${error.message}`)
        } finally {
          rmSync(path, { force: true })
        }
      }
    }
    if (ids.length) await call(cli, request, { action: "order", ids })
    if (missing.length) log(`Folder no longer there: ${missing.join(", ")}`)
    if (left)
      log(
        `Left in Smith: ${left} agents of projects ${request.all ? "whose folder is gone" : "that are not in its sidebar (--all brings them)"}.`
      )
    if (!request.dry) log(`Brought over ${brought} agents.`)
    if (kept) log(`${kept} were here already.`)
    if (failed.length)
      throw new Error(
        `${failed.length} agents did not come over. Run it again to retry.\n${failed.join("\n")}`
      )
    return { brought, kept }
  } finally {
    db?.close()
    rmSync(work, { recursive: true, force: true })
  }
}
