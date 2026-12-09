import { describe, expect, it } from "vite-plus/test"

import { displayFilePath, fileTabPath, isOutsideFilePath } from "./file-paths"
import {
  parseFileLinkHref,
  parseFileReference,
  splitOutputReferences,
} from "./file-references"

describe("displayFilePath", () => {
  it("shows the home folder as ~", () => {
    expect(displayFilePath("/Users/ali/.config/notes.md")).toBe(
      "~/.config/notes.md"
    )
    expect(displayFilePath("/home/ali/x.txt")).toBe("~/x.txt")
    expect(displayFilePath("/etc/hosts")).toBe("/etc/hosts")
    expect(displayFilePath("src/app.ts")).toBe("src/app.ts")
  })

  it("uses the home folder when it is known", () => {
    expect(displayFilePath("/root/x.txt", "/root")).toBe("~/x.txt")
    expect(displayFilePath("/root", "/root/")).toBe("~")
    expect(displayFilePath("/rooted/x.txt", "/root")).toBe("/rooted/x.txt")
    expect(displayFilePath("/Users/ali/x.txt", "/root")).toBe(
      "/Users/ali/x.txt"
    )
  })
})

describe("isOutsideFilePath", () => {
  it("is true for absolute and ~ paths", () => {
    expect(isOutsideFilePath("/etc/hosts")).toBe(true)
    expect(isOutsideFilePath("~/x.md")).toBe(true)
    expect(isOutsideFilePath("src/app.ts")).toBe(false)
    expect(isOutsideFilePath("~backup.txt")).toBe(false)
  })
})

describe("fileTabPath", () => {
  it("keys a file inside the folder by its path from the folder", () => {
    expect(fileTabPath("/work/app/src/a.ts", "/work/app")).toBe("src/a.ts")
    expect(fileTabPath("/work/app/src/a.ts", "/work/app/")).toBe("src/a.ts")
    expect(fileTabPath("./src/a.ts", "/work/app")).toBe("src/a.ts")
  })

  it("keys a file outside the folder by its absolute path", () => {
    expect(fileTabPath("/work/other/a.ts", "/work/app")).toBe(
      "/work/other/a.ts"
    )
    expect(fileTabPath("/work/apple/a.ts", "/work/app")).toBe(
      "/work/apple/a.ts"
    )
    expect(fileTabPath("/etc/hosts", "")).toBe("/etc/hosts")
  })
})

describe("links to absolute paths", () => {
  it("finds absolute and ~ paths in text", () => {
    expect(parseFileReference("/etc/nginx/nginx.conf:12")).toEqual({
      path: "/etc/nginx/nginx.conf",
      line: 12,
    })
    expect(parseFileReference("~/.config/app.toml")).toEqual({
      path: "~/.config/app.toml",
    })
    expect(parseFileLinkHref("/Users/ali/notes.md#L3-L5")).toEqual({
      path: "/Users/ali/notes.md",
      line: 3,
      endLine: 5,
    })
  })

  it("finds absolute paths in tool output, without the base folder", () => {
    const segments = splitOutputReferences(
      "/var/log/app.log:4:error\n~/notes/todo.md\n",
      "src"
    )
    expect(
      segments.flatMap((segment) =>
        "reference" in segment ? [segment.reference] : []
      )
    ).toEqual([
      { path: "/var/log/app.log", line: 4 },
      { path: "~/notes/todo.md" },
    ])
  })
})
