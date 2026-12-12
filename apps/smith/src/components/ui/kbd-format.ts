import { detectPlatform } from "@tanstack/react-hotkeys"

/**
 * The text of keyboard shortcuts for `Kbd`. A shortcut can come as
 * "Alt+Shift+1", "⌥ ⇧ 1", "⌘ Enter" or "Esc Esc". On macOS, `Kbd` draws
 * the modifiers as symbols; elsewhere as words: "Alt+Shift+1".
 */
export type ShortcutModifier = "command" | "control" | "option" | "shift"

export type ShortcutArrow = "down" | "left" | "right" | "up"

export type ShortcutToken =
  | { type: "modifier"; modifier: ShortcutModifier; label: string }
  | { type: "arrow"; arrow: ShortcutArrow; label: string }
  | { type: "separator"; value: "/" }
  | { type: "text"; value: string }

/** Whether `Kbd` draws modifier symbols (macOS) or words (Windows, Linux). */
export const kbdUsesSymbols = detectPlatform() === "mac"

const modifierTokenPattern =
  /(Shift|Control|Ctrl|Command|Cmd|Meta|Alt|Option|⇧|⌃|⌘|⌥|↑|↓|←|→|\s+|\/|\+)/gi

const modifierLabels: Record<ShortcutModifier, string> = {
  command: "Command",
  control: "Control",
  option: "Option",
  shift: "Shift",
}

const modifierSymbols: Record<ShortcutModifier, string> = {
  command: "⌘",
  control: "⌃",
  option: "⌥",
  shift: "⇧",
}

// Off macOS, Command is the Control key: the shortcuts that show ⌘ also
// take Control there (for example ⌘↩ to send).
const modifierWords: Record<ShortcutModifier, string> = {
  command: "Ctrl",
  control: "Ctrl",
  option: "Alt",
  shift: "Shift",
}

const arrowLabels: Record<ShortcutArrow, string> = {
  down: "Arrow down",
  left: "Arrow left",
  right: "Arrow right",
  up: "Arrow up",
}

const arrowSymbols: Record<ShortcutArrow, string> = {
  down: "↓",
  left: "←",
  right: "→",
  up: "↑",
}

function getShortcutModifier(value: string): ShortcutModifier | null {
  const normalized = value.toLowerCase()

  if (value === "⌘" || normalized === "command") return "command"
  if (normalized === "cmd" || normalized === "meta") return "command"
  if (value === "⌃" || normalized === "control") return "control"
  if (normalized === "ctrl") return "control"
  if (value === "⌥" || normalized === "option") return "option"
  if (normalized === "alt") return "option"
  if (value === "⇧" || normalized === "shift") return "shift"

  return null
}

function getShortcutArrow(value: string): ShortcutArrow | null {
  if (value === "↑") return "up"
  if (value === "↓") return "down"
  if (value === "←") return "left"
  if (value === "→") return "right"

  return null
}

export function tokenizeShortcut(value: string) {
  const rawTokens = value
    .split(modifierTokenPattern)
    .filter((token) => token.length > 0)

  const shortcutTokens: ShortcutToken[] = []

  for (let index = 0; index < rawTokens.length; index += 1) {
    const token = rawTokens[index]!
    const modifier = getShortcutModifier(token)
    const arrow = getShortcutArrow(token)

    if (modifier) {
      shortcutTokens.push({
        type: "modifier",
        modifier,
        label: modifierLabels[modifier],
      })
      continue
    }

    if (arrow) {
      shortcutTokens.push({
        type: "arrow",
        arrow,
        label: arrowLabels[arrow],
      })
      continue
    }

    if (token === "/") {
      shortcutTokens.push({ type: "separator", value: token })
      continue
    }

    if (token === "+") {
      const previousModifier = getShortcutModifier(rawTokens[index - 1] ?? "")
      const nextModifier = getShortcutModifier(rawTokens[index + 1] ?? "")
      if (previousModifier || nextModifier) continue
    }

    if (token.trim().length === 0) continue

    shortcutTokens.push({ type: "text", value: token })
  }

  return shortcutTokens
}

/**
 * A shortcut as text: "⌥⇧1" with `symbols` (macOS), "Alt+Shift+1"
 * without. Keys after a modifier join it; other keys stay apart, as in
 * "Esc Esc".
 */
export function formatShortcutText(value: string, symbols = kbdUsesSymbols) {
  let text = ""
  let afterModifier = false
  for (const token of tokenizeShortcut(value)) {
    const part =
      token.type === "modifier"
        ? (symbols ? modifierSymbols : modifierWords)[token.modifier]
        : token.type === "arrow"
          ? arrowSymbols[token.arrow]
          : token.value
    const joiner = text === "" ? "" : afterModifier ? (symbols ? "" : "+") : " "
    text += joiner + part
    afterModifier = token.type === "modifier"
  }
  return text
}
