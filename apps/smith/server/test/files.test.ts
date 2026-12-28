import assert from "node:assert/strict"
import {
  mkdir,
  readFile,
  realpath,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises"
import { dirname, join } from "node:path"
import { test } from "node:test"

import {
  checkDirectory,
  projectFavicon,
  projectImageFile,
  projectTree,
  readProjectFile,
  resolveDirectory,
  searchDirectories,
  writeProjectFile,
} from "../src/services/files.ts"
import { tempDir } from "./support.ts"

void test("workspace files reject traversal, escaped symlinks, and binary data", async () => {
  const root = await tempDir("smith-files-test-")
  const workspace = join(root, "workspace")
  await mkdir(workspace)
  await writeFile(join(workspace, "readme.md"), "hello")
  await writeFile(join(workspace, "binary"), Buffer.from([0, 1, 2]))
  await writeFile(join(root, "secret"), "outside")
  await symlink(join(root, "secret"), join(workspace, "escaped"))
  assert.equal((await readProjectFile(workspace, "readme.md")).content, "hello")
  await assert.rejects(readProjectFile(workspace, "../secret"), /inside/)
  await assert.rejects(readProjectFile(workspace, "escaped"), /inside/)
  await assert.rejects(readProjectFile(workspace, "binary"), /Binary/)
  assert.ok((await projectTree(workspace)).includes("readme.md"))
  // An absolute path names a file outside the project on purpose.
  const outside = await readProjectFile(workspace, join(root, "secret"))
  assert.equal(outside.content, "outside")
  assert.equal(outside.path, join(root, "secret"))
  assert.equal(outside.outside, true)
  assert.equal(outside.resolved, await realpath(join(root, "secret")))
  assert.equal(
    (await readProjectFile(workspace, "readme.md")).outside,
    undefined
  )
})

void test("image files have a version for the viewer, and only images are served raw", async () => {
  const workspace = await tempDir("smith-files-test-")
  // A 1×1 PNG.
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64"
  )
  await writeFile(join(workspace, "dot.PNG"), png)
  await writeFile(join(workspace, "icon.svg"), "<svg/>")
  await writeFile(join(workspace, "notes.txt"), "text")

  const read = await readProjectFile(workspace, "dot.PNG")
  assert.deepEqual(read.image, { mimeType: "image/png", size: png.length })
  assert.equal(read.content, "")
  assert.ok(read.version)
  // A change of the file changes the version, so the viewer loads it again.
  await writeFile(join(workspace, "dot.PNG"), Buffer.concat([png, png]))
  assert.notEqual(
    (await readProjectFile(workspace, "dot.PNG")).version,
    read.version
  )

  // An SVG is text, and also an image.
  const svg = await readProjectFile(workspace, "icon.svg")
  assert.equal(svg.content, "<svg/>")
  assert.equal(svg.image, undefined)
  assert.equal(
    (await projectImageFile(workspace, "icon.svg")).mimeType,
    "image/svg+xml"
  )

  assert.equal(
    (await projectImageFile(workspace, "dot.PNG")).mimeType,
    "image/png"
  )
  await assert.rejects(projectImageFile(workspace, "notes.txt"), /images/)
  await assert.rejects(projectImageFile(workspace, "../dot.PNG"), /inside/)
})

void test("workspace file saves keep the mode and stop on a conflict", async () => {
  const root = await tempDir("smith-files-write-test-")
  const workspace = join(root, "workspace")
  await mkdir(workspace)
  const file = join(workspace, "run.sh")
  await writeFile(file, "echo one\n", { mode: 0o755 })
  await writeFile(join(root, "secret"), "outside")
  await symlink(join(root, "secret"), join(workspace, "escaped"))

  const read = await readProjectFile(workspace, "run.sh")
  const saved = await writeProjectFile(
    workspace,
    "run.sh",
    "echo two\n",
    read.version
  )
  assert.equal(await readFile(file, "utf8"), "echo two\n")
  assert.equal((await stat(file)).mode & 0o777, 0o755)
  assert.equal(
    saved.version,
    (await readProjectFile(workspace, "run.sh")).version
  )

  await assert.rejects(
    writeProjectFile(workspace, "run.sh", "echo three\n", read.version),
    /changed on disk/
  )
  await writeProjectFile(workspace, "run.sh", "echo three\n", undefined)
  assert.equal(await readFile(file, "utf8"), "echo three\n")

  await assert.rejects(
    writeProjectFile(workspace, "../secret", "x", undefined),
    /inside/
  )
  await assert.rejects(
    writeProjectFile(workspace, "escaped", "x", undefined),
    /inside/
  )
  await assert.rejects(
    writeProjectFile(workspace, "missing.txt", "x", undefined),
    /not found/i
  )
  assert.equal(await readFile(join(root, "secret"), "utf8"), "outside")
})

void test("a project favicon is found in its folder, or in a monorepo app", async () => {
  const plain = await tempDir("smith-files-test-")
  assert.equal(await projectFavicon(plain), null)

  const web = await tempDir("smith-files-test-")
  await mkdir(join(web, "public"))
  await writeFile(join(web, "public", "favicon.ico"), "ico")
  await writeFile(join(web, "public", "favicon.svg"), "<svg/>")
  // An SVG comes before an ICO in the same folder.
  assert.equal((await projectFavicon(web))?.path, "public/favicon.svg")

  const monorepo = await tempDir("smith-files-test-")
  await mkdir(join(monorepo, "apps", "web", "src", "app"), { recursive: true })
  await writeFile(
    join(monorepo, "apps", "web", "src", "app", "icon.png"),
    "png"
  )
  const favicon = await projectFavicon(monorepo)
  assert.equal(favicon?.path, "apps/web/src/app/icon.png")
  assert.match(favicon?.version ?? "", /^\d+-3$/)
})

/** A project folder with these files. */
async function projectWith(files: Record<string, string>) {
  const root = await tempDir("smith-files-test-")
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(root, dirname(path)), { recursive: true })
    await writeFile(join(root, path), content)
  }
  return root
}

void test("a project can have a favicon for each theme", async () => {
  const assets = "apps/web/public/assets"
  const both = await projectFavicon(
    await projectWith({
      [`${assets}/favicon-dark.svg`]: "<svg />",
      [`${assets}/favicon-light.svg`]: "<svg/>",
    })
  )
  assert.equal(both?.path, `${assets}/favicon-light.svg`)
  assert.match(both?.version ?? "", /^\d+-6$/)
  assert.equal(both?.dark?.path, `${assets}/favicon-dark.svg`)
  assert.match(both?.dark?.version ?? "", /^\d+-7$/)

  // The two can have different types; an SVG comes before a PNG.
  const mixed = await projectFavicon(
    await projectWith({
      "public/favicon-light.png": "png",
      "public/favicon-dark.png": "png",
      "public/favicon-dark.svg": "<svg/>",
    })
  )
  assert.equal(mixed?.path, "public/favicon-light.png")
  assert.equal(mixed?.dark?.path, "public/favicon-dark.svg")
})

void test("one theme favicon is for both themes", async () => {
  for (const name of ["favicon-light.svg", "favicon-dark.png"]) {
    const favicon = await projectFavicon(
      await projectWith({ [`public/${name}`]: "icon" })
    )
    assert.equal(favicon?.path, `public/${name}`)
    assert.equal(favicon?.dark, undefined)
  }
  // A file over the size limit does not count.
  const large = await projectFavicon(
    await projectWith({
      "public/favicon-light.svg": "x".repeat(1_000_001),
      "public/favicon-dark.svg": "<svg/>",
    })
  )
  assert.equal(large?.path, "public/favicon-dark.svg")
  assert.equal(large?.dark, undefined)
})

void test("an exact favicon name comes before the theme names and public/assets", async () => {
  const theme = {
    "favicon-light.svg": "<svg/>",
    "favicon-dark.svg": "<svg/>",
    "public/favicon-light.svg": "<svg/>",
    "public/favicon-dark.svg": "<svg/>",
  }
  const path = async (files: Record<string, string>) => {
    const favicon = await projectFavicon(await projectWith(files))
    assert.equal(favicon?.dark, undefined)
    return favicon?.path
  }
  // Also when the exact name is in a later folder, or in an app.
  for (const exact of [
    "public/favicon.ico",
    "www/apple-icon.png",
    "packages/ui/src/icon.png",
  ]) {
    assert.equal(await path({ ...theme, [exact]: "icon" }), exact)
    assert.equal(
      await path({ "public/assets/favicon.svg": "<svg/>", [exact]: "icon" }),
      exact
    )
  }
  assert.equal(
    await path({ ...theme, "public/assets/favicon.png": "png" }),
    "public/assets/favicon.png"
  )
})

void test("folder search matches words across separators, not every subfolder", async () => {
  const root = await tempDir("smith-search-test-")
  const home = await tempDir("smith-search-home-")
  for (const path of ["code/pi-trader/docs", "code/pi-trader/src", "code/pico"])
    await mkdir(join(root, path), { recursive: true })
  const previousHome = process.env.HOME
  process.env.HOME = home
  try {
    const names = async (query: string) =>
      (await searchDirectories(query, root)).map((entry) =>
        entry.value.slice(root.length)
      )
    assert.deepEqual(await names("pi trader"), ["/code/pi-trader"])
    assert.deepEqual(await names("pi-trader"), ["/code/pi-trader"])
    assert.deepEqual(await names("trader docs"), ["/code/pi-trader/docs"])
    assert.deepEqual((await names("pi")).slice(0, 2).sort(), [
      "/code/pi-trader",
      "/code/pico",
    ])
  } finally {
    process.env.HOME = previousHome
  }
})

void test("resolveDirectory creates a missing folder only inside the home folder", async () => {
  const home = await tempDir("smith-create-home-")
  const outside = await tempDir("smith-create-outside-")
  const realHome = await realpath(home)
  await mkdir(join(home, "code", "existing"), { recursive: true })
  await writeFile(join(home, "file"), "not a folder")
  await symlink(outside, join(home, "escape"))
  const previousHome = process.env.HOME
  process.env.HOME = home
  try {
    // Check mode reports and makes nothing.
    assert.deepEqual(await checkDirectory("~/code/existing", "/"), {
      exists: true,
      path: join(realHome, "code", "existing"),
      canCreate: false,
    })
    assert.deepEqual(await checkDirectory("~/code/new/deep", "/"), {
      exists: false,
      canCreate: true,
    })
    await assert.rejects(stat(join(home, "code", "new")))
    const refused = async (input: string, reason: RegExp) => {
      const check = await checkDirectory(input, home)
      assert.equal(check.exists, false)
      assert.equal(check.canCreate, false)
      assert.match(check.reason ?? "", reason)
      await assert.rejects(
        resolveDirectory(input, home, { create: true }),
        reason
      )
    }
    await refused(join(outside, "new"), /only creates folders inside/)
    await refused("~/../new", /only creates folders inside/)
    await refused("code/../../new", /only creates folders inside/)
    await refused("~/escape/new", /only creates folders inside/)
    await refused("~/file/new", /is not a folder/)
    await refused("~/file", /Not a directory/)
    await assert.rejects(
      resolveDirectory(" ", home, { create: true }),
      /required/
    )
    await assert.rejects(
      resolveDirectory("~/code/new", home),
      /Directory not found/
    )

    // Create makes the nested folder; an existing folder is unchanged.
    const created = await resolveDirectory("~/code/new/deep", "/", {
      create: true,
    })
    assert.equal(created, join(realHome, "code", "new", "deep"))
    assert.ok((await stat(created)).isDirectory())
    assert.equal(
      await resolveDirectory("code/existing", home, { create: true }),
      join(realHome, "code", "existing")
    )
    assert.equal(await resolveDirectory("~", "/", { create: true }), realHome)
    assert.equal((await checkDirectory("~/code/new/deep", "/")).exists, true)
  } finally {
    process.env.HOME = previousHome
  }
})
