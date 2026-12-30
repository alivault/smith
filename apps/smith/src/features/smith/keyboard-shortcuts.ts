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

// True on a phone or a tablet with no mouse or trackpad. There, the Return key
// of the keyboard adds a line in the composer, and the Send button sends. A
// hardware keyboard sends with Cmd+Enter or Ctrl+Enter.
export function isTouchOnlyDevice() {
  if (typeof window === "undefined" || !window.matchMedia) return false
  return (
    window.matchMedia("(pointer: coarse)").matches &&
    !window.matchMedia("(any-pointer: fine)").matches
  )
}

// Does this Enter key press add a line instead of sending?
export function enterAddsLine(event: {
  shiftKey: boolean
  metaKey: boolean
  ctrlKey: boolean
}) {
  if (event.shiftKey) return true
  return isTouchOnlyDevice() && !event.metaKey && !event.ctrlKey
}

// The modifier for Smith shortcuts. On macOS, Control is free because the
// browser uses Command. On Windows and Linux, the browser uses Control, so
// Smith uses Alt.
export const appModifier = isMacPlatform ? "Control" : "Alt"

export const appModifierFlag = isMacPlatform
  ? ({ ctrl: true } as const)
  : ({ alt: true } as const)

// Alt+1…9 opens a sidebar agent by number on all platforms. On macOS,
// Control+1…9 often switches desktops, so Smith does not use it.
export const agentNumberModifier = "Alt"

export const agentNumberModifierFlag = { alt: true } as const

export function agentNumberShortcut(number: number) {
  return `${agentNumberModifier}+${number}`
}

// Alt+arrow keys move through the conversation on all platforms: Left and
// Right go to the previous and next message, Down to the bottom. Alt+Up
// edits the message queued last. On macOS, Control+arrow keys open Mission Control and switch
// desktops, so Smith does not use them.
export const conversationNavModifierFlag = { alt: true } as const

export function conversationNavShortcut(
  key: "ArrowLeft" | "ArrowRight" | "ArrowDown"
) {
  return `Alt+${key}`
}

// The keys of a waiting question (see `agent/ask-shortcuts.ts`): Alt+Shift
// with a key, on all platforms, matched by `event.code`. Plain Alt+1…9
// stays for agents, and Alt+Up for the queue. Alt+Shift+0 focuses the
// question.
// Change the modifiers here only: the key matching and the hints read them.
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

// Pull uses Alt+P on macOS. On Windows and Linux, Alt+P is Push, so Pull
// uses Alt+L.
export const pullShortcut = isMacPlatform ? "Alt+P" : "Alt+L"

// Keys that open a right sidebar pane, with the app modifier and Shift.
export const rightSidebarPaneShortcutKeys = {
  files: "F",
  [GIT_CHANGES_TAB]: "G",
  [GIT_HISTORY_TAB]: "H",
} as const

export type RightSidebarShortcutPane = keyof typeof rightSidebarPaneShortcutKeys

export function rightSidebarPaneShortcut(pane: RightSidebarShortcutPane) {
  return appShortcut(`Shift+${rightSidebarPaneShortcutKeys[pane]}`)
}

/**
 * The shortcut that the menus show for the command palette: Command+K on
 * macOS, as in most Mac apps. Control+K also opens it there.
 */
export const commandPaletteShortcut = isMacPlatform ? "Meta+K" : "Alt+K"

export function appShortcut(keys: string) {
  return `${appModifier}+${keys}`
}

/** Hides the panes beside the conversation, or shows them again. */
export const sidePanesShortcut = appShortcut("\\")
/** Shows the pane that has the focus alone, or shows all panes again. */
export const expandPaneShortcut = appShortcut("Shift+\\")

/** Go through the tabs of a pane; Alt on all platforms. */
export const previousTabShortcut = "Alt+["
export const nextTabShortcut = "Alt+]"
// Control on all platforms: on Windows and Linux, Alt+Shift+[ is for the
// sections of the sidebar.
export const moveTabLeftShortcut = "Control+Shift+["
export const moveTabRightShortcut = "Control+Shift+]"
export const closeTabShortcut = appShortcut("W")

export function formatShortcutLabel(hotkey: string) {
  return formatForDisplay(hotkey, { useSymbols: true })
}

export function matchesShortcutEvent(event: KeyboardEvent, hotkey: string) {
  return matchesKeyboardEvent(event, hotkey as Hotkey)
}
