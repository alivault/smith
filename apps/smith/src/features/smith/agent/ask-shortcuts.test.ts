import { describe, expect, test } from "vite-plus/test"

import {
  askShortcutAction,
  askShortcutTarget,
  newestAskCard,
  type AskShortcutKeys,
  type AskShortcutTargetLike,
} from "./ask-shortcuts"
import {
  askFocusShortcut,
  askNoShortcut,
  askOptionShortcut,
  askSendShortcut,
  askShortcutModifiers,
  askYesShortcut,
} from "@/features/smith/keyboard-shortcuts"

function keys(code: string, modifiers: Partial<AskShortcutKeys> = {}) {
  return {
    code,
    altKey: true,
    ctrlKey: false,
    metaKey: false,
    shiftKey: true,
    ...modifiers,
  }
}

describe("askShortcutAction", () => {
  test("Alt+Shift+1…9 choose an option by event.code", () => {
    expect(askShortcutAction(keys("Digit1"))).toEqual({
      type: "option",
      index: 0,
    })
    expect(askShortcutAction(keys("Digit9"))).toEqual({
      type: "option",
      index: 8,
    })
    // 0 is not an option: it focuses the question.
    expect(askShortcutAction(keys("Digit0"))).toEqual({ type: "focus" })
    expect(askShortcutAction(keys("Numpad1"))).toBeNull()
  })

  test("Alt+Shift+Y, N, Enter and 0", () => {
    expect(askShortcutAction(keys("KeyY"))).toEqual({ type: "yes" })
    expect(askShortcutAction(keys("KeyN"))).toEqual({ type: "no" })
    expect(askShortcutAction(keys("Enter"))).toEqual({ type: "send" })
    expect(askShortcutAction(keys("NumpadEnter"))).toEqual({ type: "send" })
    expect(askShortcutAction(keys("Digit0"))).toEqual({ type: "focus" })
    // Alt+Shift+Q stays "show or hide the queue".
    expect(askShortcutAction(keys("KeyQ"))).toBeNull()
    // Alt+Shift+Up stays "previous agent" on Windows and Linux.
    expect(askShortcutAction(keys("ArrowUp"))).toBeNull()
    expect(askShortcutAction(keys("ArrowDown"))).toBeNull()
  })

  test("leaves plain Alt+1…9, Alt+ArrowUp and Alt+Q to the app", () => {
    expect(askShortcutAction(keys("Digit1", { shiftKey: false }))).toBeNull()
    expect(askShortcutAction(keys("ArrowUp", { shiftKey: false }))).toBeNull()
    expect(askShortcutAction(keys("KeyQ", { shiftKey: false }))).toBeNull()
    expect(askShortcutAction(keys("KeyY", { shiftKey: false }))).toBeNull()
  })

  test("needs Alt", () => {
    expect(askShortcutAction(keys("Digit1", { altKey: false }))).toBeNull()
  })

  test("not with Control or Command", () => {
    expect(askShortcutAction(keys("Digit2", { ctrlKey: true }))).toBeNull()
    expect(askShortcutAction(keys("KeyY", { ctrlKey: true }))).toBeNull()
    expect(askShortcutAction(keys("Digit1", { metaKey: true }))).toBeNull()
    expect(askShortcutAction(keys("Enter", { metaKey: true }))).toBeNull()
  })

  test("the labels use the same keys", () => {
    expect(askOptionShortcut(3)).toBe("Alt+Shift+3")
    expect(askYesShortcut).toBe("Alt+Shift+Y")
    expect(askNoShortcut).toBe("Alt+Shift+N")
    expect(askSendShortcut).toBe("Alt+Shift+Enter")
    expect(askFocusShortcut).toBe("Alt+Shift+0")
    expect(askShortcutModifiers).toEqual({ alt: true, shift: true })
  })
})

function element(
  tagName: string,
  props: Partial<AskShortcutTargetLike> = {},
  ancestors: Array<string> = []
): AskShortcutTargetLike {
  return {
    tagName: tagName.toUpperCase(),
    isContentEditable: false,
    closest: (selector: string) =>
      selector.split(",").some((part) => ancestors.includes(part.trim()))
        ? {}
        : null,
    ...props,
  }
}

describe("askShortcutTarget", () => {
  test("the composer", () => {
    expect(askShortcutTarget(element("textarea", { name: "prompt" }))).toBe(
      "composer"
    )
  })

  test("another field where the user types", () => {
    expect(askShortcutTarget(element("textarea"))).toBe("editable")
    expect(askShortcutTarget(element("input", { type: "text" }))).toBe(
      "editable"
    )
    expect(askShortcutTarget(element("input"))).toBe("editable")
    expect(askShortcutTarget(element("select"))).toBe("editable")
    expect(askShortcutTarget(element("div", { isContentEditable: true }))).toBe(
      "editable"
    )
    // The file editor (CodeMirror) and the terminal.
    expect(
      askShortcutTarget(element("span", {}, ['[contenteditable="true"]']))
    ).toBe("editable")
    expect(askShortcutTarget(element("textarea", {}, [".xterm"]))).toBe(
      "editable"
    )
  })

  test("the question card, with its other answer field", () => {
    expect(
      askShortcutTarget(
        element("input", { type: "text" }, ["[data-ask-shortcuts]"])
      )
    ).toBe("question")
    expect(
      askShortcutTarget(
        element("input", { type: "radio" }, ["[data-ask-shortcuts]"])
      )
    ).toBe("question")
  })

  test("other elements", () => {
    expect(askShortcutTarget(element("body"))).toBe("other")
    expect(askShortcutTarget(element("button"))).toBe("other")
    expect(askShortcutTarget(element("input", { type: "checkbox" }))).toBe(
      "other"
    )
    expect(askShortcutTarget(null)).toBe("other")
  })
})

describe("newestAskCard", () => {
  const isBefore = (a: { at: number }, b: { at: number }) => a.at < b.at

  test("takes the last card in the page", () => {
    const cards = [{ at: 3 }, { at: 9 }, { at: 1 }]
    expect(newestAskCard(cards, isBefore)).toBe(cards[1])
  })

  test("skips the cards that do not show", () => {
    const cards = [
      { at: 1, shown: true },
      { at: 2, shown: true },
      { at: 5, shown: false },
    ]
    expect(newestAskCard(cards, isBefore, (card) => card.shown)).toBe(cards[1])
    expect(newestAskCard(cards, isBefore, () => false)).toBeUndefined()
  })

  test("one card, and none", () => {
    const card = { at: 0 }
    expect(newestAskCard([card], isBefore)).toBe(card)
    expect(newestAskCard([], isBefore)).toBeUndefined()
  })
})
