import { describe, expect, test } from "vite-plus/test"

import {
  fileMention,
  fileTreeMenuTarget,
  isMovedFile,
  movedTabPath,
  nameWithoutExtensionLength,
  newEntryFolder,
} from "@/features/smith/file-tree-menu-model"

const CWD = "/Users/me/code/app"

describe("file tree menu", () => {
  test("a file of the project has a relative and a full path", () => {
    const target = fileTreeMenuTarget("src/main.ts", CWD, CWD)
    expect(target).toEqual({
      absolutePath: `${CWD}/src/main.ts`,
      tabPath: "src/main.ts",
      relativePath: "src/main.ts",
      isFolder: false,
    })
    expect(fileMention(target)).toBe("@src/main.ts")
  })

  test("a path stays relative to the agent's folder when the tree shows a folder in it", () => {
    const target = fileTreeMenuTarget("lib/a.ts", `${CWD}/src`, CWD)
    expect(target.relativePath).toBe("src/lib/a.ts")
    expect(target.absolutePath).toBe(`${CWD}/src/lib/a.ts`)
  })

  test("a folder keeps its slash only in the prompt", () => {
    const target = fileTreeMenuTarget("src/lib/", CWD, CWD)
    expect(target.isFolder).toBe(true)
    expect(target.absolutePath).toBe(`${CWD}/src/lib`)
    expect(fileMention(target)).toBe("@src/lib/")
  })

  test("a file outside the project has only a full path", () => {
    const target = fileTreeMenuTarget("notes.md", "/Users/me/code", CWD)
    expect(target.relativePath).toBeUndefined()
    expect(fileMention(target)).toBe("@/Users/me/code/notes.md")
  })

  test("a path at the root of the disk has one slash", () => {
    expect(fileTreeMenuTarget("etc/", "/", CWD).absolutePath).toBe("/etc")
  })

  test("a path with a space gets quotes in the prompt", () => {
    expect(fileMention(fileTreeMenuTarget("my file.md", CWD, CWD))).toBe(
      '@"my file.md"'
    )
  })

  test("a new entry goes into the folder, or beside the file", () => {
    const folderOf = (path: string, root = CWD) =>
      newEntryFolder(fileTreeMenuTarget(path, root, CWD))
    expect(folderOf("src/lib/")).toBe(`${CWD}/src/lib`)
    expect(folderOf("src/main.ts")).toBe(`${CWD}/src`)
    expect(folderOf("README.md")).toBe(CWD)
    expect(folderOf("hosts", "/")).toBe("/")
  })

  test("open tabs follow a renamed file or folder", () => {
    const folder = { from: `${CWD}/src`, to: `${CWD}/source` }
    expect(movedTabPath("src/lib/a.ts", folder, CWD)).toBe("source/lib/a.ts")
    expect(movedTabPath("src2/a.ts", folder, CWD)).toBe("src2/a.ts")
    const outside = { from: "/tmp/a.txt", to: "/tmp/b.txt" }
    expect(movedTabPath("/tmp/a.txt", outside, CWD)).toBe("/tmp/b.txt")
  })

  test("a deleted folder takes the files in it", () => {
    const move = { from: `${CWD}/src` }
    expect(isMovedFile("src/lib/a.ts", move, CWD)).toBe(true)
    expect(isMovedFile("src.ts", move, CWD)).toBe(false)
  })

  test("a rename selects the name without its extension", () => {
    expect(nameWithoutExtensionLength("main.test.ts")).toBe(9)
    expect(nameWithoutExtensionLength(".env")).toBe(4)
    expect(nameWithoutExtensionLength("Makefile")).toBe(8)
  })
})
