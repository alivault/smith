import { patchSSH } from "./ssh-patch.mjs"
import { patchSearch } from "./search-patch.mjs"
import { lentFile, patchChanges } from "./changes-patch.mjs"
import { patchPhone } from "./phone-patch.mjs"
import { patchPictures, pictures } from "./pictures-patch.mjs"
import { patchQueue } from "./queue-patch.mjs"
import { added, hold, narration, patchSteps, scroll } from "./steps-patch.mjs"
import { patchTerminals } from "./terminal-patch.mjs"
import { controls, patchSettings } from "./settings-patch.mjs"
import { createHash } from "node:crypto"
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  lstatSync,
  writeFileSync,
} from "node:fs"
import { findPackageJSON } from "node:module"
import { dirname, join } from "node:path"
import { patchConversations } from "./conversation-patch.mjs"
import { assets, brand, supported, replaceOnce } from "./branding/patch.mjs"

// Smith's commands on the server's local owner channel.
const ownCommands = ["smith-control", "smith-import"]

// The private runtime lives outside the package manager's tree. In particular,
// never write to a pnpm hardlink, nor copy a running worker's files in place.
export function runtime(request) {
  const manifest = realpathSync(
    findPackageJSON("@earendil-works/pi-roam", import.meta.url)
  )
  const pkg = JSON.parse(readFileSync(manifest, "utf8"))
  const base = dirname(manifest)
  const bin = pkg.bin["pi-roam"]
  // These commands only talk to the already running instance. Leave stop and
  // diagnostics available even if the next release fails its patch checks.
  if (!["start", "restart", "server", ...ownCommands].includes(request.action))
    return join(base, bin)
  if (pkg.version !== supported)
    throw new Error(
      `Review the Smith patches for Roam ${pkg.version}; expected ${supported}`
    )
  const deps = Object.keys(pkg.dependencies).map((name) => [
    name,
    dirname(realpathSync(findPackageJSON(name, manifest))),
  ])
  const hash = createHash("sha256").update(
    JSON.stringify([manifest, pkg.version, deps])
  )
  for (const file of [
    "./runtime.mjs",
    "./conversation-patch.mjs",
    "./changes-patch.mjs",
    `./vcs/${lentFile}`,
    "./search-patch.mjs",
    "./queue-patch.mjs",
    "./steps-patch.mjs",
    "./pictures-patch.mjs",
    "./phone-patch.mjs",
    ...[...added, narration, scroll, hold, ...pictures].map(
      (n) => "./transcript/" + n
    ),
    "./ssh-patch.mjs",
    "./terminal-patch.mjs",
    "./settings-patch.mjs",
    "./push-worker.js",
    "./branding/patch.mjs",
    "./branding/login.css",
    ...assets.map((n) => "./branding/" + n),
  ])
    hash.update(readFileSync(new URL(file, import.meta.url)))
  const smithControls = controls()
  hash.update(smithControls)
  const cache = join(request.dir, ".smith-runtime")
  if (!existsSync(cache)) mkdirSync(cache, { mode: 0o700 })
  if (!lstatSync(cache).isDirectory())
    throw new Error("Expected a private Smith runtime directory")
  const target = join(cache, hash.digest("hex").slice(0, 24))
  const cli = join(target, bin)
  function cached() {
    const stat = lstatSync(target, { throwIfNoEntry: false })
    if (!stat) return false
    if (
      !stat.isDirectory() ||
      !lstatSync(cli, { throwIfNoEntry: false })?.isFile() ||
      realpathSync(cli) !==
        join(realpathSync(cache), target.slice(cache.length + 1), bin)
    )
      throw new Error("Expected an intact private Smith runtime")
    // This is a corruption/partial-install check, not a trust boundary against
    // the OS account that can already edit both the launcher and the cache.
    const receipt = join(target, ".smith-patches.json")
    if (!lstatSync(receipt, { throwIfNoEntry: false })?.isFile())
      throw new Error("Missing private runtime patch receipt")
    const files = JSON.parse(readFileSync(receipt, "utf8"))
    if (!Object.hasOwn(files, "dist/main.js"))
      throw new Error("Missing private runtime patch")
    for (const [file, digest] of Object.entries(files)) {
      const path = join(target, file)
      if (
        !/^[a-zA-Z0-9_./-]+$/.test(file) ||
        file.includes("..") ||
        !lstatSync(path, { throwIfNoEntry: false })?.isFile() ||
        realpathSync(path) !== join(realpathSync(target), file) ||
        hashFile(path) !== digest
      )
        throw new Error(
          "Smith runtime patch changed. Stop Smith and move the private cache aside."
        )
    }
    return true
  }
  if (cached()) return cli
  const stage = mkdtempSync(join(cache, ".building-"))
  try {
    cpSync(base, stage, {
      recursive: true,
      filter: (src) => src !== join(base, "node_modules"),
    })
    patchRuntime(stage, smithControls)
    // Link the exact dependency graph resolved by the installed package, not
    // the workspace's versions of React and Chord. Works under pnpm and npm.
    for (const [name, source] of deps) {
      const link = join(stage, "node_modules", name)
      mkdirSync(dirname(link), { recursive: true })
      symlinkSync(source, link, "junction")
    }
    try {
      renameSync(stage, target)
    } catch (error) {
      if (!cached()) throw error
    }
    return cli
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

function hashFile(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex")
}
function patchRuntime(root, smithControls) {
  const changed = new Set()
  function patch(file, edits) {
    const path = join(root, file)
    let source = readFileSync(path, "utf8")
    for (const [from, to] of edits) source = replaceOnce(source, from, to, file)
    writeFileSync(path, source)
    changed.add(file)
  }
  function add(file, source) {
    writeFileSync(join(root, file), source, { flag: "wx" })
    changed.add(file)
  }
  brand(root, patch)
  patchConversations(patch)
  patchChanges(patch, add)
  patchSearch(patch)
  patchQueue(patch)
  patchSteps(patch, add)
  patchPictures(patch, add)
  patchPhone(patch)
  patchSSH(patch)
  patchTerminals(patch)
  patchSettings(patch)
  const controlsFile = "dist/src/web/smith-controls.js"
  add(controlsFile, smithControls)
  // Roam owns the root worker. Keep its cache and fetch paths untouched.
  const fetchHook = 'self.addEventListener("fetch", (event) => {'
  const worker = readFileSync(
    new URL("./push-worker.js", import.meta.url),
    "utf8"
  )
  patch("src/web/public/sw.js", [[fetchHook, worker + "\n" + fetchHook]])
  // Add Smith's fixed commands to the existing local owner CLI. Reuse its transport,
  // server authentication and directory selection; never offer a generic RPC.
  const status = 'command2==="status"?await status(dirs)'
  const control =
    'console.log(JSON.stringify(await commandOn(dirs.data,command2,JSON.parse((await import("node:fs")).readFileSync(0,"utf8")))))'
  // A disabled or broken Smith worker must never resume a restricted session
  // without its policy hook. The runtime applies its normal required-plugin
  // validation and respects administrative denies at startup and on apply.
  const runner = `[plugin("pi.runner").name,{job:"starts every session's worker",facets:["server","worker"]}]`
  const required = `[plugin("alivault.smith").name,{job:"enforces Smith session profiles",facets:["server","worker","web"]}]`
  patch("dist/main.js", [
    [
      status,
      `${JSON.stringify(ownCommands)}.includes(command2)?${control}:${status}`,
    ],
    [runner, `${runner},${required}`],
  ])
  const files = Object.fromEntries(
    [...changed].map((file) => [file, hashFile(join(root, file))])
  )
  writeFileSync(join(root, ".smith-patches.json"), JSON.stringify(files), {
    flag: "wx",
    mode: 0o600,
  })
}
