import { library } from "./bundle.mjs"
import { legacyUsage, legacy } from "./legacy.mjs"
import { importArgs, importSmith, importUsage } from "./import/run.mjs"
import { control, controlArgs, usage as controlUsage } from "./control.mjs"
import { spawn, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { once } from "node:events"
import {
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { keepGood, restoreGood } from "./good.mjs"
import { runtime } from "./runtime.mjs"
import { homedir } from "node:os"
import { dirname, join, resolve, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"

const commands = [
  "start",
  "login",
  "server",
  "status",
  "stop",
  "restart",
  "apply",
]
const help = `Usage: smith-next [${commands.join("|")}] [--dir PATH] [--port N]

  start    Start in the background if needed and print an owner sign-in link (default)
  login    Same as start; keep the owner link private
  server   Run in the foreground
  status   Show server status
  stop     Stop the server
  restart  Stop and start in the background
  apply    Sync and apply plugin changes to the running server

${controlUsage}

  mcp [--allow-control]  Run a local stdio MCP server (read-only by default)

  forward [user@]HOST --ports LIST  Local preview via a trusted SSH server

  linear login|status|logout|listen [--dir PATH]   Optional Linear integration

${importUsage}

${legacyUsage}

  --dir PATH  Dedicated Smith Next directory (default: ~/.smith-next)
  --port N    Override the port for this start (default: 3143; 0: free port)
  --wait N    Seconds to wait for shutdown on stop or restart (default: 10)`

export function options(args) {
  // Allow --dir before or after the verb. --wait is boolean only in agent mode.
  const mode =
    args[args[0] === "--dir" ? 2 : args[0]?.startsWith("--dir=") ? 1 : 0]
  const agent = mode === "agent"
  let parsed
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: {
        ...(mode === "mcp" ? { "allow-control": { type: "boolean" } } : {}),
        json: { type: "boolean" },
        workspace: { type: "string" },
        help: { type: "boolean", short: "h" },
        dir: { type: "string" },
        port: { type: "string" },
        wait: { type: agent ? "boolean" : "string" },
        ...(agent
          ? {
              machine: { type: "string" },
              steer: { type: "boolean" },
              conversation: { type: "string" },
              last: { type: "string" },
              entry: { type: "string" },
              "include-tools": { type: "boolean" },
              profile: { type: "string" },
              worktree: { type: "boolean" },
              model: { type: "string" },
              timeout: { type: "string" },
            }
          : {}),
      },
    })
  } catch (error) {
    // parseArgs diagnostics otherwise repeat unknown flags, including an
    // answer that happened to start with a dash.
    if (agent && args.includes("answer"))
      throw new Error(
        "Invalid agent answer arguments. Use -- before a value beginning with a dash."
      )
    throw error
  }
  const { values, positionals } = parsed
  if (values.help || (agent && positionals[1] === "help")) return null
  const [command = "start"] = positionals
  if (values.dir?.trim() === "") throw new Error("--dir must not be empty")
  const dir = resolve(values.dir ?? join(homedir(), ".smith-next"))
  if (command === "mcp") {
    if (
      positionals.length !== 1 ||
      values.json ||
      values.wait !== undefined ||
      values.port !== undefined ||
      values.workspace !== undefined
    )
      throw new Error(help)
    return {
      action: "smith-control",
      dir,
      argv: ["smith-control", "--dir", dir],
      mcp: true,
      allowControl: values["allow-control"] === true,
    }
  }
  if (command === "agent" || command === "project" || command === "machine") {
    if (values.worktree && positionals[1] !== "start")
      throw new Error("Use --worktree with agent start")
    const wait = agent && (values.wait === true || positionals[1] === "wait")
    if (
      values.timeout !== undefined &&
      (!wait || !/^[1-9]\d{0,5}$/.test(values.timeout))
    )
      throw new Error(
        "Use --timeout with a positive number of seconds when waiting"
      )
    return {
      wait,
      worktree: values.worktree,
      timeout: Number(values.timeout ?? 0),
      action: "smith-control",
      dir,
      argv: ["smith-control", "--dir", dir],
      payload: controlArgs(positionals, values),
      json: values.json,
    }
  }
  if (
    !commands.includes(command) ||
    positionals.length > 1 ||
    values.workspace !== undefined ||
    values.json
  )
    throw new Error(help)
  const action = command === "login" ? "start" : command
  const argv = [action, "--dir", dir]
  if (values.port !== undefined) {
    if (
      !["start", "server", "restart"].includes(action) ||
      !/^\d+$/.test(values.port) ||
      Number(values.port) > 65535
    ) {
      throw new Error(
        "Use --port 0..65535 with start, login, server or restart"
      )
    }
    argv.push("--port", values.port)
  }
  if (values.wait !== undefined) {
    if (
      !["restart", "stop"].includes(action) ||
      !/^[1-9]\d*$/.test(values.wait)
    ) {
      throw new Error(
        "Use --wait with a positive number of seconds for stop or restart"
      )
    }
    argv.push("--wait", values.wait)
  }
  return { action, dir, argv }
}

const stat = (path) => lstatSync(path, { throwIfNoEntry: false })
const plugin = fileURLToPath(new URL("../plugins/smith/", import.meta.url))
const marker = ".smith-next"

// Include paths and file boundaries so renames and deletions also trigger an update.
const constant = (name, value) =>
  `export const ${name}:string=${JSON.stringify(value)}\n`
// In a package, beside this. In a checkout, where it is built.
const extension =
  ["../extension/", "../../chrome-extension/dist/"]
    .map((path) => fileURLToPath(new URL(path, import.meta.url)))
    .find((path) => stat(join(path, "manifest.json"))) ?? ""
const browserEntry = Buffer.from(
  constant(
    "childEntry",
    fileURLToPath(new URL("./browser-child.mjs", import.meta.url))
  ) + constant("extensionFolder", extension)
)
function fingerprint(root, assets) {
  const hash = createHash("sha256")
  function visit(path) {
    const info = lstatSync(path)
    if (info.isDirectory()) {
      for (const name of readdirSync(path).sort()) {
        if (path === root && name === marker) continue
        hash.update(JSON.stringify(name))
        visit(join(path, name))
      }
      hash.update("/")
    } else if (info.isFile()) {
      const bytes =
        assets?.get(relative(root, path).replaceAll("\\", "/")) ??
        readFileSync(path)
      hash.update(`${bytes.length}:`).update(bytes)
    } else {
      throw new Error(`Not a regular file or directory: ${path}`)
    }
  }
  visit(root)
  return hash.digest("hex")
}

function syncPlugin(dir, source, assets) {
  const plugins = join(dir, "plugins")
  const target = join(plugins, "smith")
  if (!stat(plugins)) mkdirSync(plugins, { mode: 0o700 })
  if (!stat(plugins).isDirectory())
    throw new Error(`Expected a directory, not a link or file: ${plugins}`)
  const previous = stat(target)
  const expected = fingerprint(source, assets)
  if (
    JSON.parse(readFileSync(join(source, "plugin.json"), "utf8")).name !==
    "alivault.smith"
  ) {
    throw new Error(`Missing Smith plugin in ${source}`)
  }
  if (previous) {
    const stamp = join(target, marker)
    const actual = fingerprint(target)
    if (!stat(stamp)?.isFile() || readFileSync(stamp, "utf8") !== actual) {
      throw new Error(
        `Refusing to replace unmanaged or edited files. Move ${target} aside first.`
      )
    }
    if (actual === expected) return
  }

  // Stage outside Roam's plugin root. Keep the old tree if installation fails.
  const work = mkdtempSync(join(dir, ".smith-install-"))
  const next = join(work, "next")
  const old = join(work, "old")
  try {
    cpSync(source, next, { recursive: true })
    for (const [file, bytes] of assets ?? [])
      writeFileSync(join(next, file), bytes)
    if (fingerprint(next) !== expected)
      throw new Error("Plugin source changed during staging. Retry the update.")
    writeFileSync(join(next, marker), expected, { flag: "wx" })
    if (previous) renameSync(target, old)
    try {
      renameSync(next, target)
    } catch (error) {
      if (previous) renameSync(old, target)
      throw error
    }
    if (previous) rmSync(old, { recursive: true })
  } finally {
    if (!stat(old)) rmSync(work, { recursive: true, force: true })
  }
}

export function prepare({ action, dir }, source = plugin) {
  const starting = ["start", "server", "restart"].includes(action)
  const root = stat(dir)
  if (root && !root.isDirectory())
    throw new Error(`Expected a dedicated directory: ${dir}`)
  const owner = join(dir, marker)
  if (
    !stat(owner)?.isFile() ||
    readFileSync(owner, "utf8") !== "alivault.smith\n"
  ) {
    if (!starting || (root && readdirSync(dir).length)) {
      throw new Error(
        `Not a Smith Next directory: ${dir}. Start with an empty --dir.`
      )
    }
    if (!root) mkdirSync(dir, { recursive: true, mode: 0o700 })
    writeFileSync(owner, "alivault.smith\n", { flag: "wx" })
  }
  if (!starting && action !== "apply") return
  // Seed only once: Roam accepts comments and trailing commas in user-edited config.
  const config = join(dir, "pi.json")
  if (!stat(config)) {
    const defaults = {
      port: 3143,
      plugins: { off: ["pi.home", "pi.onboarding"] },
    }
    writeFileSync(config, `${JSON.stringify(defaults, null, 2)}\n`, {
      flag: "wx",
      mode: 0o600,
    })
  }
  if (source !== plugin) return syncPlugin(dir, source)
  return import("./ui.mjs").then(async ({ webAssets }) => {
    const assets = await webAssets(source)
    assets.set("push/library.ts", library(source, "push/library.ts"))
    assets.set(
      "browser/own/library.ts",
      library(source, "browser/own/library.ts")
    )
    assets.set("browser/entry.ts", browserEntry)
    syncPlugin(dir, source, assets)
  })
}

async function starting(argv) {
  const child = spawn(process.execPath, argv, {
    stdio: ["inherit", "pipe", "pipe"],
  })
  relay(child.stderr, process.stderr)
  let words = ""
  let text = ""
  child.stderr.on("data", (part) => (words += part))
  child.stdout.setEncoding("utf8").on("data", (part) => (text += part))
  const [code] = await once(child, "close")
  // Never persist the one-time owner link. Print it only to the invoking
  // terminal and keep the provider's protocol and URL unchanged.
  process.stdout.write(text.replace(/^Pi Roam on /m, "Smith Next on "))
  // `start` also answers for a server that runs already, of any version.
  return { code: code ?? 1, started: /^starting: /m.test(words) }
}

// Set for the process that restarts, by the one that asked for it.
const detached = "SMITH_NEXT_DETACHED"

/** Whoever reads may be gone, and the work goes on. */
function relay(from, to) {
  to.on("error", () => {})
  from.on("data", (part) => to.write(part))
}

/**
 * An agent may restart the server that it runs in. Stopping the server ends the
 * agent's commands, this one too, before the new server starts. So another
 * process does it, in a session of its own.
 */
async function restartApart(args) {
  const bin = fileURLToPath(new URL("../bin/smith.mjs", import.meta.url))
  const child = spawn(process.execPath, [bin, ...args], {
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, [detached]: "1" },
  })
  relay(child.stdout, process.stdout)
  relay(child.stderr, process.stderr)
  const [code] = await once(child, "close")
  process.exitCode = code ?? 1
}

export async function launch(args) {
  const apart = process.env[detached] !== undefined
  // The server that starts here must not hand this on to its agents.
  delete process.env[detached]
  if (apart)
    for (const stream of [process.stdout, process.stderr])
      stream.on("error", () => {})
  if (args[0] === "forward")
    return import("./forward.mjs").then(({ forward }) => forward(args.slice(1)))
  if (args[0] === "linear") {
    if (args[1] !== "listen")
      return import("./linear/index.mjs").then(({ linear }) =>
        linear(args.slice(1))
      )
    const { values } = parseArgs({
      args: args.slice(2),
      options: { dir: { type: "string" } },
    })
    const request = options([
      "agent",
      "list",
      ...(values.dir === undefined ? [] : ["--dir", values.dir]),
    ])
    await prepare(request)
    return import("./linear-bridge.mjs").then(({ listenLinear }) =>
      listenLinear(runtime(request), request)
    )
  }
  if (args[0] === "legacy") return legacy(args.slice(1))
  if (args[0] === "import") {
    const request = importArgs(args.slice(1))
    if (!request) return console.log(`Usage:\n${importUsage}`)
    await prepare(request)
    return void (await importSmith(runtime(request), request))
  }
  const request = options(args)
  if (!request) return console.log(help)
  await prepare(request)
  const cli = runtime(request)
  if (request.mcp)
    return import("./mcp.mjs").then(({ serveMcp }) => serveMcp(cli, request))
  if (request.action === "smith-control") return control(cli, request)
  // Keep the native foreground process, terminal signals and exit status where supported.
  const argv = [cli, ...request.argv]
  if (request.action === "restart" && !apart) return restartApart(args)
  if (["start", "restart"].includes(request.action)) {
    const { dir } = request
    const { code, started } = await starting(argv)
    if (code === 0 && started) keepGood(dir, cli)
    process.exitCode = code
    const good =
      code !== 0 && request.action === "restart" && restoreGood(dir, cli)
    if (!good) return
    console.error(
      "smith-next: The new version did not start. Going back to the one before."
    )
    const back = await starting([good, ...request.argv])
    console.error(
      back.code === 0
        ? "smith-next: Smith Next runs again, without your changes. See the log above and logs/server.log."
        : "smith-next: The one before did not start either."
    )
    return
  }
  if (process.execve)
    return process.execve(
      process.execPath,
      [process.execPath, ...argv],
      process.env
    )
  const result = spawnSync(process.execPath, argv, { stdio: "inherit" })
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
}
