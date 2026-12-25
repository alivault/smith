import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { options, prepare } from "../lib/launcher.mjs"

const read = (path) => readFileSync(path, "utf8")
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "smith-next-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const source = join(root, "source")
  const dir = join(root, "data")
  const target = join(dir, "plugins", "smith")
  mkdirSync(source)
  writeFileSync(
    join(source, "plugin.json"),
    JSON.stringify({ name: "alivault.smith" })
  )
  writeFileSync(join(source, "web.tsx"), "first")
  const run = (action = "start") => prepare({ action, dir }, source)
  return { source, dir, target, run }
}

test("commands target a single explicit directory and support a temporary port", () => {
  assert.deepEqual(options([]).argv, [
    "start",
    "--dir",
    join(homedir(), ".smith-next"),
  ])
  assert.deepEqual(options(["login"]).argv, options(["start"]).argv)
  assert.deepEqual(options(["--dir", "a b", "server", "--port=0"]).argv, [
    "server",
    "--dir",
    join(process.cwd(), "a b"),
    "--port",
    "0",
  ])
  assert.deepEqual(options(["restart", "--dir", ".", "--wait", "5"]).argv, [
    "restart",
    "--dir",
    process.cwd(),
    "--wait",
    "5",
  ])
  for (const args of [
    ["--pi", "default"],
    ["--dir", ""],
    ["--port", "65536"],
    ["--port", "1.1"],
    ["apply", "start"],
    ["unknown"],
  ]) {
    assert.throws(() => options(args))
  }
})

test("seeds a dedicated Roam, syncs changed files and leaves user config and other plugins alone", (t) => {
  const { run, source, dir, target } = fixture(t)
  mkdirSync(dir)
  run()
  const config = join(dir, "pi.json")
  assert.deepEqual(JSON.parse(read(config)), {
    port: 3143,
    plugins: { off: ["pi.home", "pi.onboarding"] },
  })
  const web = join(target, "web.tsx")
  assert.equal(read(web), "first")
  const before = statSync(web)
  const settings = '// customized\n{"port":4312,}\n'
  writeFileSync(config, settings)
  const other = join(dir, "plugins", "mine")
  mkdirSync(other)
  run("restart")
  assert.equal(statSync(web).ino, before.ino)
  mkdirSync(join(source, "web"))
  renameSync(join(source, "web.tsx"), join(source, "web", "main.tsx"))
  run("apply")
  assert.equal(existsSync(web), false)
  assert.equal(read(join(target, "web", "main.tsx")), "first")
  assert.equal(read(config), settings)
  assert.ok(existsSync(other))
})

test("never adopts a nonempty directory or a linked plugin root", (t) => {
  const { run, source, dir } = fixture(t)
  mkdirSync(dir)
  writeFileSync(join(dir, "pi.json"), "existing")
  assert.throws(() => run(), /Not a Smith Next/)
  assert.deepEqual(readdirSync(dir), ["pi.json"])
  assert.equal(read(join(dir, "pi.json")), "existing")
  rmSync(join(dir, "pi.json"))
  run()
  renameSync(join(dir, "plugins"), join(dir, "saved"))
  symlinkSync(source, join(dir, "plugins"), "dir")
  assert.throws(() => run(), /Expected a directory/)
  assert.equal(existsSync(join(source, "smith")), false)
})

test("preserves edits and permits status and stop even when sync would fail", (t) => {
  const { run, target } = fixture(t)
  run("server")
  const file = join(target, "web.tsx")
  writeFileSync(file, "local changes")
  assert.throws(() => run("apply"), /edited files/)
  run("status")
  run("stop")
  assert.equal(read(file), "local changes")
})

test("status runs the installed Roam CLI without relying on PATH", (t) => {
  const { run, dir } = fixture(t)
  run()
  const cli = fileURLToPath(new URL("../bin/smith.mjs", import.meta.url))
  const result = spawnSync(process.execPath, [cli, "status", "--dir", dir], {
    env: { ...process.env, PATH: "" },
    encoding: "utf8",
  })
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stdout, /not running/)
  assert.ok(result.stdout.includes(dir))
})
