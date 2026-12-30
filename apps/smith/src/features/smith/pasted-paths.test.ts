import { expect, test } from "vite-plus/test"

import { isPastedPath } from "@/features/smith/pasted-paths"

const files = [{ name: "image.png" }]

test("the path or the name of a pasted file is not text", () => {
  for (const text of [
    "/Users/Ali/Library/Application Support/com.raycast.macos/clipboard/file-984a.jpg",
    "file:///Users/Ali/shot%201.png",
    "C:\\Users\\Ali\\shot 1.png",
    "image.png",
    "/tmp/a.png\n/tmp/b.png\n",
  ])
    expect(isPastedPath(text, files)).toBe(true)
})

test("text that came with a picture stays", () => {
  for (const text of [
    "",
    "Name\tPrice\nTea\t3",
    "see /tmp/a.png",
    "/tmp/a.png\nlook at this",
    "/goal make it faster",
    "other.png",
    "https://example.com/a.png",
  ])
    expect(isPastedPath(text, files)).toBe(false)
})
