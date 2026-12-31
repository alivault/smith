import { describe, expect, test } from "vite-plus/test"

import {
  fileMention,
  fileTreeMenuTarget,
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
})
