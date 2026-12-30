import {
  detectPlatform,
  formatForDisplay,
  matchesKeyboardEvent,
  type Hotkey,
} from "@tanstack/react-hotkeys"

import {
  GIT_CHANGES_TAB,
  GIT_HISTORY_TAB,
} from "@/features/smith/plugins/git-tabs"

export const isMacPlatform = detectPlatform() === "mac"

export function isTouchOnlyDevice() {
  if (typeof window === "undefined" || !window.matchMedia) return false
  return (
    window.matchMedia("(pointer: coarse)").matches &&
    !window.matchMedia("(any-pointer: fine)").matches
  )
}

export function enterAddsLine(event: {
  shiftKey: boolean
  metaKey: boolean
  ctrlKey: boolean
}) {
  if (event.shiftKey) return true
  return isTouchOnlyDevice() && !event.metaKey && !event.ctrlKey
}

export const appModifier = isMacPlatform ? "Control" : "Alt"

export const appModifierFlag = isMacPlatform
  ? ({ ctrl: true } as const)
  : ({ alt: true } as const)

export const agentNumberModifier = "Alt"

export const agentNumberModifierFlag = { alt: true } as const

export function agentNumberShortcut(number: number) {
  return `${agentNumberModifier}+${number}`
}

export const conversationNavModifierFlag = { alt: true } as const

export function conversationNavShortcut(
  key: "ArrowLeft" | "ArrowRight" | "ArrowDown"
) {
  return `Alt+${key}`
}

export const askShortcutModifiers = { alt: true, shift: true } as const

function askShortcut(key: string) {
  const { alt, shift } = askShortcutModifiers
  return [alt && "Alt", shift && "Shift", key].filter(Boolean).join("+")
}

export function askOptionShortcut(number: number) {
  return askShortcut(String(number))
}

export const askYesShortcut = askShortcut("Y")
export const askNoShortcut = askShortcut("N")
export const askSendShortcut = askShortcut("Enter")
export const askFocusShortcut = askShortcut("0")

export const pullShortcut = isMacPlatform ? "Alt+P" : "Alt+L"

export const rightSidebarPaneShortcutKeys = {
  files: "F",
  [GIT_CHANGES_TAB]: "G",
  [GIT_HISTORY_TAB]: "H",
} as const

export type RightSidebarShortcutPane = keyof typeof rightSidebarPaneShortcutKeys

export function rightSidebarPaneShortcut(pane: RightSidebarShortcutPane) {
  return appShortcut(`Shift+${rightSidebarPaneShortcutKeys[pane]}`)
}

export const commandPaletteShortcut = isMacPlatform ? "Meta+K" : "Alt+K"

export function appShortcut(keys: string) {
  return `${appModifier}+${keys}`
}

export const sidePanesShortcut = appShortcut("\\")
export const expandPaneShortcut = appShortcut("Shift+\\")

export const previousTabShortcut = "Alt+["
export const nextTabShortcut = "Alt+]"
export const moveTabLeftShortcut = "Alt+Shift+["
export const moveTabRightShortcut = "Alt+Shift+]"
export const closeTabShortcut = appShortcut("W")

export function formatShortcutLabel(hotkey: string) {
  return formatForDisplay(hotkey, { useSymbols: true })
}

export function matchesShortcutEvent(event: KeyboardEvent, hotkey: string) {
  return matchesKeyboardEvent(event, hotkey as Hotkey)
}
