import assert from "node:assert/strict"
import {
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises"
import { homedir } from "node:os"
import { basename, join } from "node:path"
import { test } from "node:test"

import { changeFile, parseFileChange } from "../src/services/file-changes.ts"
import { projectTree } from "../src/services/files.ts"
import { tempDir } from "./support.ts"

async function setup() {
  const root = await realpath(await tempDir("smith-file-changes-"))
  const cwd = join(root, "project")
  const trashFolder = join(root, "trash")
  await mkdir(join(cwd, "src"), { recursive: true })
  await mkdir(trashFolder)
  await writeFile(join(cwd, "src", "app.ts"), "app\n")
  await writeFile(join(cwd, "src", "other.ts"), "other\n")
  const trash = (path: string) =>
    rename(path, join(trashFolder, basename(path)))
  return { root, cwd, trashFolder, trash }
}

void test("a new file and folder appear, and never replace an old one", async () => {
  const { cwd } = await setup()
  const src = join(cwd, "src")
  const file = await changeFile(
    { action: "create-file", path: src, name: " new.ts " },
    cwd
  )
  assert.equal(file.path, join(src, "new.ts"))
  assert.equal(await readFile(file.path, "utf8"), "")
  await changeFile({ action: "create-folder", path: src, name: "lib" }, cwd)
  assert.ok((await stat(join(src, "lib"))).isDirectory())
  for (const action of ["create-file", "create-folder"] as const)
    await assert.rejects(
      changeFile({ action, path: src, name: "app.ts" }, cwd),
      /exists already/
    )
  assert.equal(await readFile(join(src, "app.ts"), "utf8"), "app\n")
})

void test("the tree has empty folders on their own list", async () => {
  const { cwd } = await setup()
  await mkdir(join(cwd, "empty", "inner"), { recursive: true })
  await mkdir(join(cwd, "node_modules", "x"), { recursive: true })
  assert.deepEqual(await projectTree(cwd), {
    paths: ["src/app.ts", "src/other.ts"],
    emptyFolders: ["empty/inner/"],
  })
})

void test("a name cannot leave its folder", async () => {
  const { cwd } = await setup()
  for (const name of [
    "",
    "  ",
    ".",
    "..",
    "../out.ts",
    "a/b.ts",
    "a\\b",
    "a\0",
  ])
    await assert.rejects(
      changeFile({ action: "create-file", path: cwd, name }, cwd)
    )
  await assert.rejects(
    changeFile(
      { action: "rename", path: join(cwd, "src", "app.ts"), name: "../app.ts" },
      cwd
    )
  )
})

void test("a rename keeps the content, changes the case, and replaces nothing", async () => {
  const { cwd } = await setup()
  const src = join(cwd, "src")
  const renamed = await changeFile(
    { action: "rename", path: join(src, "app.ts"), name: "main.ts" },
    cwd
  )
  assert.equal(renamed.path, join(src, "main.ts"))
  assert.equal(await readFile(renamed.path, "utf8"), "app\n")
  await changeFile(
    { action: "rename", path: renamed.path, name: "Main.ts" },
    cwd
  )
  assert.ok((await readdir(src)).includes("Main.ts"))
  await assert.rejects(
    changeFile(
      { action: "rename", path: join(src, "Main.ts"), name: "other.ts" },
      cwd
    ),
    /exists already/
  )
  assert.equal(await readFile(join(src, "other.ts"), "utf8"), "other\n")
})

void test("delete moves to the Trash, and says when it cannot", async () => {
  const { cwd, trashFolder, trash } = await setup()
  const file = join(cwd, "src", "app.ts")
  const failed = await changeFile(
    { action: "delete", path: file, permanent: false },
    cwd,
    () => Promise.reject(new Error("no Trash"))
  )
  assert.equal(failed.trashFailed, true)
  assert.equal(await readFile(file, "utf8"), "app\n")

  await changeFile(
    { action: "delete", path: file, permanent: false },
    cwd,
    trash
  )
  assert.equal(await readFile(join(trashFolder, "app.ts"), "utf8"), "app\n")

  await changeFile(
    { action: "delete", path: join(cwd, "src"), permanent: true },
    cwd,
    trash
  )
  assert.deepEqual(await readdir(cwd), [])
  await assert.rejects(
    changeFile({ action: "delete", path: file, permanent: true }, cwd, trash),
    /does not exist any more/
  )
})

void test("deleting a link leaves its target", async () => {
  const { root, cwd, trash } = await setup()
  const target = join(root, "kept")
  await mkdir(target)
  await writeFile(join(target, "note"), "kept")
  await symlink(target, join(cwd, "link"))
  await changeFile(
    { action: "delete", path: join(cwd, "link"), permanent: true },
    cwd,
    trash
  )
  assert.equal(await readFile(join(target, "note"), "utf8"), "kept")
})

void test("the agent's folder, the home folder, and what holds them stay", async () => {
  const { root, cwd, trash } = await setup()
  const alias = join(root, "alias")
  await symlink(root, alias)
  for (const path of [cwd, root, join(alias, "project"), homedir(), "/"])
    for (const permanent of [false, true])
      await assert.rejects(
        changeFile({ action: "delete", path, permanent }, cwd, trash),
        /in use/
      )
  await assert.rejects(
    changeFile({ action: "rename", path: cwd, name: "moved" }, cwd),
    /in use/
  )
  assert.equal(await readFile(join(cwd, "src", "app.ts"), "utf8"), "app\n")
})

void test("a request names a known action, and permanent only as true", () => {
  assert.throws(() => parseFileChange({ action: "wipe", path: "/a" }))
  assert.throws(() => parseFileChange({ action: "rename", path: "/a" }))
  assert.throws(() => parseFileChange({ action: "delete" }))
  assert.deepEqual(
    parseFileChange({ action: "delete", path: "/a", permanent: "yes" }),
    { action: "delete", path: "/a", permanent: false }
  )
})
