import assert from "node:assert/strict"
import { execFile, spawn } from "node:child_process"
import { mkdir, readFile, realpath, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"
import { promisify } from "node:util"

import { byteRange } from "../src/api.ts"
import { resolveOpenFile } from "../src/extensions/open-file.ts"
import {
  projectFilesExist,
  projectRawFile,
  readProjectFile,
  writeProjectFile,
} from "../src/services/files.ts"
import { tempDir } from "./support.ts"

const run = promisify(execFile)

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
)

async function setup() {
  const root = await tempDir("smith-files-outside-")
  const cwd = join(root, "project")
  const home = join(root, "home")
  const other = join(root, "other")
  await mkdir(join(cwd, "src"), { recursive: true })
  await mkdir(join(home, ".config"), { recursive: true })
  await mkdir(other)
  await writeFile(join(cwd, "src", "app.ts"), "app\n")
  await writeFile(join(home, ".config", "notes.md"), "home notes\n")
  await writeFile(join(other, "log.txt"), "one\ntwo\n")
  await writeFile(join(other, "dot.png"), PNG)
  await writeFile(join(root, "secret"), "outside")
  return { root, cwd, home, other }
}

async function withHome<T>(home: string, body: () => Promise<T>) {
  const previous = process.env.HOME
  process.env.HOME = home
  try {
    return await body()
  } finally {
    process.env.HOME = previous
  }
}

function within<T>(promise: Promise<T>, ms = 5000) {
  let timer: NodeJS.Timeout | undefined
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`timed out after ${ms} ms`)),
        ms
      )
    }),
  ]).finally(() => clearTimeout(timer))
}

void test("read, raw, and exists take absolute and ~ paths outside the folder", async () => {
  const { cwd, home, other } = await setup()
  await withHome(home, async () => {
    const absolute = await readProjectFile(cwd, join(other, "log.txt"))
    assert.equal(absolute.content, "one\ntwo\n")
    assert.equal(absolute.outside, true)
    assert.equal(absolute.resolved, await realpath(join(other, "log.txt")))

    const tilde = await readProjectFile(cwd, "~/.config/notes.md")
    assert.equal(tilde.content, "home notes\n")
    assert.equal(tilde.path, "~/.config/notes.md")
    assert.equal(tilde.outside, true)
    assert.equal(
      tilde.resolved,
      await realpath(join(home, ".config", "notes.md"))
    )

    const inside = await readProjectFile(cwd, join(cwd, "src", "app.ts"))
    assert.equal(inside.outside, undefined)

    const image = await readProjectFile(cwd, join(other, "dot.png"))
    assert.deepEqual(image.image, { mimeType: "image/png", size: PNG.length })
    assert.equal(image.outside, true)
    const raw = await projectRawFile(cwd, join(other, "dot.png"))
    assert.equal(raw.mimeType, "image/png")
    assert.equal(raw.resolved, await realpath(join(other, "dot.png")))

    assert.deepEqual(
      await projectFilesExist(cwd, [
        "src/app.ts",
        join(other, "log.txt"),
        "~/.config/notes.md",
        "~/.config",
        "~/missing.md",
        "../secret",
        join(other, "missing.txt"),
      ]),
      {
        "src/app.ts": "src/app.ts",
        [join(other, "log.txt")]: join(other, "log.txt"),
        "~/.config/notes.md": join(home, ".config", "notes.md"),
        "~/.config": null,
        "~/missing.md": null,
        "../secret": null,
        [join(other, "missing.txt")]: null,
      }
    )
  })
})

void test("relative paths stay inside the folder", async () => {
  const { root, cwd } = await setup()
  await symlink(join(root, "secret"), join(cwd, "escaped"))
  await assert.rejects(readProjectFile(cwd, "../secret"), /inside/)
  await assert.rejects(readProjectFile(cwd, "src/../../secret"), /inside/)
  await assert.rejects(readProjectFile(cwd, "escaped"), /inside/)
  await assert.rejects(projectRawFile(cwd, "../secret"), /inside/)
  await assert.rejects(
    writeProjectFile(cwd, "../secret", "x", undefined),
    /inside/
  )
  assert.equal(await readFile(join(root, "secret"), "utf8"), "outside")
  const linked = await readProjectFile(cwd, join(cwd, "escaped"))
  assert.equal(linked.content, "outside")
  assert.equal(linked.outside, true)
})

void test("folders and FIFOs are refused, and a FIFO does not block", async () => {
  const { cwd, other } = await setup()
  const fifo = join(other, "pipe")
  await run("mkfifo", [fifo])
  await assert.rejects(
    within(readProjectFile(cwd, other)),
    /is a folder, not a file/
  )
  await assert.rejects(within(readProjectFile(cwd, fifo)), /not a regular file/)
  await assert.rejects(
    within(writeProjectFile(cwd, fifo, "x", "version")),
    /not a regular file/
  )
  await assert.rejects(within(projectRawFile(cwd, fifo)), /not a regular/)
  assert.deepEqual(await within(projectFilesExist(cwd, [fifo, other])), {
    [fifo]: null,
    [other]: null,
  })
  await assert.rejects(
    within(resolveOpenFile(cwd, { path: fifo })),
    /Not a file: .* pipe/
  )
  await assert.rejects(
    within(resolveOpenFile(cwd, { path: other })),
    /Not a file: .* folder/
  )
})

void test("a save outside the folder keeps the version check", async () => {
  const { cwd, home } = await setup()
  await withHome(home, async () => {
    const file = join(home, ".config", "notes.md")
    const read = await readProjectFile(cwd, "~/.config/notes.md")
    const saved = await writeProjectFile(
      cwd,
      "~/.config/notes.md",
      "edited\n",
      read.version
    )
    assert.equal(saved.outside, true)
    assert.equal(saved.resolved, await realpath(file))
    assert.equal(await readFile(file, "utf8"), "edited\n")

    await writeFile(file, "changed elsewhere\n")
    await assert.rejects(
      writeProjectFile(cwd, file, "mine\n", saved.version),
      /changed on disk/
    )
    assert.equal(await readFile(file, "utf8"), "changed elsewhere\n")
    await writeProjectFile(cwd, file, "mine\n", undefined)
    assert.equal(await readFile(file, "utf8"), "mine\n")
  })
})

void test("open_file takes absolute, ~, and relative paths", async () => {
  const { cwd, home, other } = await setup()
  await withHome(home, async () => {
    assert.deepEqual(
      await resolveOpenFile(cwd, { path: join(other, "log.txt"), line: 2 }),
      { path: join(other, "log.txt"), line: 2 }
    )
    assert.deepEqual(
      await resolveOpenFile(cwd, { path: "~/.config/notes.md" }),
      { path: join(home, ".config", "notes.md") }
    )
    assert.deepEqual(await resolveOpenFile(cwd, { path: "src/app.ts" }), {
      path: "src/app.ts",
    })
    await assert.rejects(
      resolveOpenFile(cwd, { path: "~/missing.md" }),
      /File not found: ~\/missing\.md/
    )
    await assert.rejects(
      resolveOpenFile(cwd, { path: join(other, "missing.txt") }),
      /File not found/
    )
  })
})

void test("the file routes read, write, and check files outside the folder", async () => {
  const { root, cwd, home, other } = await setup()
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
    const url = `http://127.0.0.1:${port}`
    const query = (path: string) =>
      `cwd=${encodeURIComponent(cwd)}&path=${encodeURIComponent(path)}`

    const read = (await (
      await fetch(`${url}/api/files/read?${query("~/.config/notes.md")}`)
    ).json()) as Record<string, unknown>
    assert.equal(read.ok, true)
    assert.equal(read.content, "home notes\n")
    assert.equal(read.outside, true)
    assert.equal(
      read.resolved,
      await realpath(join(home, ".config", "notes.md"))
    )

    const raw = await fetch(
      `${url}/api/files/raw?${query(join(other, "dot.png"))}`
    )
    assert.equal(raw.status, 200)
    assert.equal(raw.headers.get("content-type"), "image/png")
    assert.deepEqual(Buffer.from(await raw.arrayBuffer()), PNG)

    await writeFile(join(other, "clip.mp4"), "0123456789")
    const video = (await (
      await fetch(`${url}/api/files/read?${query(join(other, "clip.mp4"))}`)
    ).json()) as { content: string; media?: Record<string, unknown> }
    assert.equal(video.content, "")
    assert.deepEqual(video.media, {
      mimeType: "video/mp4",
      kind: "video",
      size: 10,
    })
    const part = await fetch(
      `${url}/api/files/raw?${query(join(other, "clip.mp4"))}`,
      { headers: { range: "bytes=2-5" } }
    )
    assert.equal(part.status, 206)
    assert.equal(part.headers.get("content-range"), "bytes 2-5/10")
    assert.equal(part.headers.get("accept-ranges"), "bytes")
    assert.equal(await part.text(), "2345")
    await writeFile(join(other, "cup.stl"), "solid cup")
    await writeFile(join(other, "cup.obj"), "v 0 0 0\n")
    await writeFile(join(other, "cup.mtl"), "newmtl red\n")
    await writeFile(join(other, "main.obj"), Buffer.from([0x4c, 0x01, 0, 0]))
    const read3d = async (name: string) =>
      (await (
        await fetch(`${url}/api/files/read?${query(join(other, name))}`)
      ).json()) as { ok: boolean; model?: unknown; error?: string }
    assert.deepEqual((await read3d("cup.stl")).model, {
      format: "stl",
      size: 9,
    })
    assert.deepEqual((await read3d("cup.obj")).model, {
      format: "obj",
      size: 8,
    })
    const compiled = await read3d("main.obj")
    assert.equal(compiled.ok, false)
    assert.match(String(compiled.error), /Binary files/)
    for (const [name, status] of [
      ["cup.stl", 200],
      ["cup.mtl", 200],
      ["main.obj", 400],
      ["log.txt", 400],
    ] as const) {
      const file = await fetch(
        `${url}/api/files/raw?${query(join(other, name))}`
      )
      assert.equal(file.status, status, name)
      await file.body?.cancel()
    }

    const beyond = await fetch(
      `${url}/api/files/raw?${query(join(other, "clip.mp4"))}`,
      { headers: { range: "bytes=20-" } }
    )
    assert.equal(beyond.status, 416)
    await beyond.body?.cancel()

    const write = (body: Record<string, unknown>) =>
      fetch(`${url}/api/files/write`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cwd, ...body }),
      })
    const saved = await write({
      path: join(other, "log.txt"),
      content: "three\n",
      version: (
        (await (
          await fetch(`${url}/api/files/read?${query(join(other, "log.txt"))}`)
        ).json()) as { version: string }
      ).version,
    })
    assert.equal(saved.status, 200)
    assert.equal(((await saved.json()) as { outside?: boolean }).outside, true)
    assert.equal(await readFile(join(other, "log.txt"), "utf8"), "three\n")
    assert.equal(
      (
        await write({
          path: join(other, "log.txt"),
          content: "x",
          version: "old",
        })
      ).status,
      409
    )
    assert.equal((await write({ path: "../secret", content: "x" })).status, 400)
    assert.equal(await readFile(join(root, "secret"), "utf8"), "outside")

    const exists = (await (
      await fetch(`${url}/api/files/exists`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          cwd,
          paths: ["~/.config/notes.md", join(other, "log.txt"), "../secret"],
        }),
      })
    ).json()) as { files: Record<string, string | null> }
    assert.deepEqual(exists.files, {
      "~/.config/notes.md": join(home, ".config", "notes.md"),
      [join(other, "log.txt")]: join(other, "log.txt"),
      "../secret": null,
    })
    assert.equal(
      (await fetch(`${url}/api/files/read?${query("../secret")}`)).status,
      400
    )
  } finally {
    child.kill("SIGTERM")
    await exited
  }
})

void test("byteRange reads one range of a Range header", () => {
  assert.equal(byteRange(undefined, 10), undefined)
  assert.equal(byteRange("bytes=0-1,4-5", 10), undefined)
  assert.deepEqual(byteRange("bytes=0-", 10), { start: 0, end: 9 })
  assert.deepEqual(byteRange("bytes=3-99", 10), { start: 3, end: 9 })
  assert.deepEqual(byteRange("bytes=-4", 10), { start: 6, end: 9 })
  assert.equal(byteRange("bytes=10-", 10), "invalid")
  assert.equal(byteRange("bytes=5-2", 10), "invalid")
  assert.equal(byteRange("bytes=-0", 10), "invalid")
})
