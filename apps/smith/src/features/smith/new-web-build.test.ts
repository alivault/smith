// @vitest-environment jsdom
import { beforeEach, describe, expect, test } from "vite-plus/test"

import { buildFiles, pageHasFiles, pageHasUnsavedState } from "./new-web-build"

const html = `
  <link rel="icon" href="/favicon.svg" />
  <script type="module" src="/assets/index-A.js"></script>
  <link rel="modulepreload" href="/assets/react-B.js" />
  <link rel="stylesheet" href="/assets/index-C.css" />`

beforeEach(() => {
  document.head.innerHTML = ""
  document.body.innerHTML = ""
})

describe("a new web build", () => {
  test("is another set of files than the page has", () => {
    document.head.innerHTML = html
    expect(buildFiles(html)).toEqual([
      "/assets/index-A.js",
      "/assets/react-B.js",
      "/assets/index-C.css",
    ])
    expect(pageHasFiles(document, buildFiles(html))).toBe(true)
    const styles = html.replace("index-C", "index-D")
    expect(pageHasFiles(document, buildFiles(styles))).toBe(false)
  })
  test("does not mind files that the page loaded later", () => {
    document.head.innerHTML = `${html}<link rel="stylesheet" href="/assets/tools-E.css" />`
    expect(pageHasFiles(document, buildFiles(html))).toBe(true)
  })
})

describe("state that a reload would lose", () => {
  test("is not in an idle page", () => {
    document.body.innerHTML = `<textarea></textarea><input type="checkbox" checked />
      <div role="dialog" hidden></div>
      <div data-conversation-viewport="true"></div>`
    expect(pageHasUnsavedState(document)).toBe(false)
  })
  test.each([
    `<div data-unsent="true"></div>`,
    `<textarea>text</textarea>`,
    `<input value="search" />`,
    `<div contenteditable="true">text</div>`,
    `<div role="dialog"></div>`,
    `<iframe></iframe>`,
    `<div data-ask-shortcuts="true"><button aria-checked="true"></button></div>`,
    `<button aria-label="Remove image"></button>`,
  ])("is in %s", (body) => {
    document.body.innerHTML = body
    expect(pageHasUnsavedState(document)).toBe(true)
  })
  test("is the place in a conversation that the user reads", () => {
    document.body.innerHTML = `<div data-conversation-viewport="true"></div>`
    const viewport = document.body.firstElementChild!
    const size = (name: string, value: number) =>
      Object.defineProperty(viewport, name, { value, configurable: true })
    size("clientHeight", 500)
    size("scrollHeight", 2000)
    viewport.scrollTop = 1380
    expect(pageHasUnsavedState(document)).toBe(false)
    viewport.scrollTop = 600
    expect(pageHasUnsavedState(document)).toBe(true)
  })
})
