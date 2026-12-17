import { describe, expect, test } from "vite-plus/test"
import { StyleModule } from "style-mod"

import { isGlobalKeyframesRule } from "@/features/smith/codemirror-styles"

/** A small document: a <head> with child nodes, enough for style-mod. */
function fakeDocument() {
  type FakeNode = { nodeName: string; textContent: string; parentNode: unknown }
  const children: Array<FakeNode> = [
    { nodeName: "LINK", textContent: "", parentNode: null },
  ]
  const head = {
    get firstChild() {
      return children[0] ?? null
    },
    get lastElementChild() {
      return children.at(-1) ?? null
    },
    insertBefore(node: FakeNode, before: FakeNode | null) {
      const index = before ? children.indexOf(before) : children.length
      children.splice(index, 0, node)
      node.parentNode = head
    },
    append(node: FakeNode) {
      const index = children.indexOf(node)
      if (index >= 0) children.splice(index, 1)
      children.push(node)
      node.parentNode = head
    },
  }
  const document = {
    head,
    createElement: (name: string): FakeNode & { setAttribute: () => void } => ({
      nodeName: name.toUpperCase(),
      textContent: "",
      parentNode: null,
      setAttribute: () => {},
    }),
  }
  return { document, children }
}

describe("CodeMirror styles", () => {
  test("knows the keyframes that styles.css has", () => {
    expect(
      isGlobalKeyframesRule("@keyframes cm-blink {50% {opacity: 0;}}")
    ).toBe(true)
    expect(isGlobalKeyframesRule("@keyframes cm-blink2 {}")).toBe(true)
    expect(isGlobalKeyframesRule("@keyframes other {}")).toBe(false)
    expect(isGlobalKeyframesRule(".cm-blink { color: red }")).toBe(false)
  })

  test("mounts without the keyframes, in a <style> at the end of <head>", () => {
    const { document, children } = fakeDocument()
    const module = new StyleModule({
      "@keyframes cm-blink": { "50%": { opacity: 0 } },
      "@keyframes kept": { "50%": { opacity: 0 } },
      ".cm-line": { color: "red" },
    })
    StyleModule.mount(document as unknown as Document, module)
    expect(children.map((child) => child.nodeName)).toEqual(["LINK", "STYLE"])
    const text = children[1]?.textContent ?? ""
    expect(text).toContain(".cm-line")
    expect(text).toContain("@keyframes kept")
    expect(text).not.toContain("cm-blink")

    // A later mount writes the same element and does not move it again.
    document.head.append({
      nodeName: "LINK",
      textContent: "",
      parentNode: null,
    })
    StyleModule.mount(document as unknown as Document, [
      module,
      new StyleModule({ ".cm-other": { color: "blue" } }),
    ])
    expect(children.map((child) => child.nodeName)).toEqual([
      "LINK",
      "STYLE",
      "LINK",
    ])
    expect(children[1]?.textContent).toContain(".cm-other")
  })
})
