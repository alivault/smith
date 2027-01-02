import { describe, expect, it } from "vite-plus/test"

import type { ComposerLineComment } from "./app-shell-composer-state"
import {
  buildComposerPromptMessage,
  parseComposerPromptMessage,
} from "./composer-utils"

const file = (text: string, snippet = "const a = 1", endLine = 47) =>
  ({
    kind: "file",
    id: "a",
    cwd: "/p",
    path: "src/tab row.ts",
    startLine: 39,
    endLine,
    snippet,
    text,
  }) satisfies ComposerLineComment

const diff = (text: string, more: object = {}): ComposerLineComment => ({
  id: "b",
  cwd: "/p",
  path: "src/b.ts",
  lineNumber: 12,
  side: "additions",
  text,
  tabKey: "changes:src/b.ts",
  tabTitle: "Working tree changes",
  commit: "working-tree",
  shortHash: "working tree",
  mode: "head",
  ...more,
})

function sent(text: string, lineComments: Array<ComposerLineComment>) {
  return parseComposerPromptMessage(
    buildComposerPromptMessage({ text, lineComments })
  )
}

describe("the comments of a sent message", () => {
  it("come back from the text", () => {
    const { text, lineComments } = sent("Please fix\n\nthese.", [
      file("hello"),
      diff("Why?"),
      diff("Old one", {
        side: "deletions",
        commit: "77aa068",
        shortHash: "77aa068",
      }),
      file("One line", "", 39),
    ])
    expect(text).toBe("Please fix\n\nthese.")
    expect(lineComments).toMatchObject([
      { path: "src/b.ts", lineNumber: 12, side: "additions", text: "Why?" },
      { side: "deletions", shortHash: "77aa068", text: "Old one" },
      {
        kind: "file",
        path: "src/tab row.ts",
        startLine: 39,
        endLine: 47,
        text: "hello",
        snippet: "const a = 1",
      },
      { startLine: 39, endLine: 39, text: "One line", snippet: "" },
    ])
  })

  it("can be all of the message", () => {
    expect(sent("", [file("hello")])).toMatchObject({
      text: "",
      lineComments: [{ text: "hello" }],
    })
  })

  it("keep their lines, blank lines and code", () => {
    const text = "First: this\n\n- a list\n\n```ts\nlet b\n```"
    const snippet = "a\n\n  ```md\n  - x:L1: y\n  ```\n- b:L2: c"
    expect(sent("", [file(text, snippet), diff(text)])).toMatchObject({
      lineComments: [{ text }, { text, snippet }],
    })
  })

  it("stay text when the message is another one", () => {
    for (const message of [
      "Hello",
      "Diff comments:\n- none so far",
      "See the File comments:\n- a.ts:L1: x",
    ])
      expect(parseComposerPromptMessage(message)).toEqual({
        text: message,
        lineComments: [],
      })
  })
})
