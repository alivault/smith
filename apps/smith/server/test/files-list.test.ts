/**
 * The file viewer's tree outside the agent's folder: `listDirectory` and
 * `GET /api/files/list` return the entries of one folder.
 */
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { chmod, mkdir, readFile, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"

import { listDirectory } from "../src/services/files.ts"
import { tempDir } from "./support.ts"

/** A home folder with files, folders, a link, and a hidden file. */
async function setup() {
  const root = await tempDir("smith-files-list-")
  const home = join(root, "home")
  const dir = join(home, "code")
  await mkdir(join(dir, "src"), { recursive: true })
  await mkdir(join(dir, "locked"))
  await writeFile(join(dir, "b.txt"), "bee\n")
  await writeFile(join(dir, "a10.md"), "ten")
  await writeFile(join(dir, "a2.md"), "two")
  await writeFile(join(dir, ".env"), "SECRET=1\n")
  await symlink(join(dir, "src"), join(dir, "link-to-src"))
  await symlink(join(dir, "gone"), join(dir, "broken-link"))
  return { root, home, dir }
}

/** Run `body` with HOME set to `home`, so `~` never names the real home. */
async function withHome<T>(home: string, body: () => Promise<T>) {
  const previous = process.env.HOME
  process.env.HOME = home
  try {
    return await body()
  } finally {
    process.env.HOME = previous
  }
}

const canTestPermissions =
  typeof process.getuid !== "function" || process.getuid() !== 0

void test("listDirectory returns one folder: kinds, links, hidden entries last", async () => {
  const { dir } = await setup()
  const listing = await listDirectory(dir)
  assert.equal(listing.dir, dir)
  assert.equal(listing.total, 8)
  assert.equal(listing.truncated, 0)
  assert.deepEqual(
    listing.entries.map((entry) => entry.name),
    [
      "a2.md",
      "a10.md",
      "b.txt",
      "broken-link",
      "link-to-src",
      "locked",
      "src",
      ".env",
    ]
  )
  const byName = new Map(listing.entries.map((entry) => [entry.name, entry]))
  assert.equal(byName.get("b.txt")?.kind, "file")
  assert.equal(byName.get("b.txt")?.size, 4)
  assert.equal(typeof byName.get("b.txt")?.mtime, "number")
  assert.equal(byName.get("src")?.kind, "directory")
  assert.equal(byName.get("src")?.size, undefined)
  assert.equal(byName.get("link-to-src")?.kind, "directory")
  assert.equal(byName.get("link-to-src")?.symlink, true)
  assert.equal(byName.get("link-to-src")?.broken, undefined)
  assert.equal(byName.get("broken-link")?.symlink, true)
  assert.equal(byName.get("broken-link")?.broken, true)
  assert.equal(byName.get(".env")?.kind, "file")
  // One level only: the files of src are not in the answer.
  assert.equal(
    listing.entries.some((entry) => entry.name.includes("/")),
    false
  )
})

void test("listDirectory takes ~ paths and refuses relative paths and files", async () => {
  const { home, dir } = await setup()
  await withHome(home, async () => {
    const tilde = await listDirectory("~/code")
    assert.equal(tilde.dir, dir)
    assert.equal(tilde.total, 8)
    const homeListing = await listDirectory("~")
    assert.deepEqual(
      homeListing.entries.map((entry) => entry.name),
      ["code"]
    )
  })
  await assert.rejects(listDirectory("code"), /absolute path or start with ~/)
  await assert.rejects(listDirectory(""), /dir is required/)
  await assert.rejects(
    listDirectory(join(dir, "b.txt")),
    (error: Error & { status?: number }) =>
      error.status === 400 && /Not a directory/.test(error.message)
  )
  await assert.rejects(
    listDirectory(join(dir, "missing")),
    (error: Error & { status?: number }) =>
      error.status === 404 && /Directory not found/.test(error.message)
  )
})

void test("listDirectory caps the entries and counts the rest", async () => {
  const { dir } = await setup()
  const listing = await listDirectory(dir, 3)
  assert.equal(listing.total, 8)
  assert.equal(listing.truncated, 5)
  assert.deepEqual(
    listing.entries.map((entry) => entry.name),
    ["a2.md", "a10.md", "b.txt"]
  )
})

void test(
  "listDirectory refuses an unreadable folder with permission denied",
  { skip: !canTestPermissions },
  async () => {
    const { dir } = await setup()
    const locked = join(dir, "locked")
    await chmod(locked, 0o000)
    try {
      await assert.rejects(
        listDirectory(locked),
        (error: Error & { status?: number }) =>
          error.status === 403 && /Permission denied/.test(error.message)
      )
    } finally {
      await chmod(locked, 0o755)
    }
  }
)

void test("GET /api/files/list answers over HTTP", async () => {
  const { root, home, dir } = await setup()
  const data = join(root, "data")
  const child = spawn(
    process.execPath,
    [
      "dist/smith-server.mjs",
      "serve",
      "--port",
      "0",
      "--data-dir",
      data,
      "--web-dir",
      "none",
    ],
    {
      env: {
        ...process.env,
        HOME: home,
        PI_CODING_AGENT_DIR: join(data, "agent"),
      },
      stdio: ["ignore", "pipe", "pipe"],
    }
  )
  let log = ""
  child.stdout.on("data", (chunk) => (log += chunk.toString()))
  child.stderr.on("data", (chunk) => (log += chunk.toString()))
  const exited = new Promise<void>((done) => child.once("exit", () => done()))
  try {
    let port: number | undefined
    for (let i = 0; i < 150 && !port; i++) {
      port = await readFile(join(data, "server.json"), "utf8").then(
        (text) => (JSON.parse(text) as { port: number }).port,
        () => undefined
      )
      if (child.exitCode !== null) throw new Error(log)
      if (!port) await new Promise((done) => setTimeout(done, 100))
    }
    assert.ok(port, log)
    const list = (path: string) =>
      fetch(
        `http://127.0.0.1:${port}/api/files/list?dir=${encodeURIComponent(path)}`
      )

    const ok = await list("~/code")
    assert.equal(ok.status, 200)
    const body = (await ok.json()) as {
      ok: boolean
      dir: string
      total: number
      entries: Array<{ name: string; kind: string }>
    }
    assert.equal(body.ok, true)
    assert.equal(body.dir, dir)
    assert.equal(body.total, 8)
    assert.equal(body.entries.at(-1)?.name, ".env")

    assert.equal((await list(join(dir, "b.txt"))).status, 400)
    assert.equal((await list("code")).status, 400)
    assert.equal((await list(join(dir, "missing"))).status, 404)
    assert.equal(
      (await fetch(`http://127.0.0.1:${port}/api/files/list`)).status,
      400
    )
  } finally {
    child.kill("SIGTERM")
    await exited
  }
})
