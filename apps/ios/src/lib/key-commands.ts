/**
 * Hardware keyboard shortcuts on iPad, like the web's (`features/smith/
 * use-app-shell-shortcuts.ts`), with ⌘ where the web uses Control: in a
 * native app ⌘ is free, and iPadOS users expect it.
 *
 * Screens register the commands that apply while they are shown
 * (`useKeyCommands`). The native module (`modules/smith-key-commands`)
 * puts them in the menu bar, where holding ⌘ shows them with their
 * titles, and sends each press back here. Without the module (an older
 * build), the commands still show in the Commands palette (⌘K).
 */
import { router, useFocusEffect } from "expo-router"
import { requireOptionalNativeModule } from "expo"
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react"

export type KeyModifier = "command" | "shift" | "alternate" | "control"

export type KeyCommand = {
  id: string
  title: string
  /**
   * A character, or escape, return, delete, up, down, left, right. Empty:
   * no key, only in the Commands palette.
   */
  input: string
  modifiers?: KeyModifier[]
  /** The menu in the menu bar, and the section in the Commands palette. */
  group: string
  /** Not in the Commands palette (the palette's own command). */
  hideInPalette?: boolean
  run: () => void
}

type NativeKeyCommands = {
  setCommands(
    commands: Array<
      Omit<KeyCommand, "run" | "modifiers"> & { modifiers: KeyModifier[] }
    >
  ): void
  addListener(
    event: "onCommand",
    listener: (event: { id: string }) => void
  ): { remove(): void }
}

const native =
  requireOptionalNativeModule<NativeKeyCommands>("SmithKeyCommands")

/** The scopes in the order they came; later scopes win a key. */
const scopes = new Map<string, KeyCommand[]>()
let snapshot: KeyCommand[] = []
const listeners = new Set<() => void>()

function publish() {
  // The newest scope (the screen on top) first: the native side keeps the
  // first command of a key.
  const seen = new Set<string>()
  const list: KeyCommand[] = []
  for (const commands of [...scopes.values()].reverse())
    for (const command of commands)
      if (!seen.has(command.id)) {
        seen.add(command.id)
        list.push(command)
      }
  snapshot = list
  native?.setCommands(
    list.flatMap(({ id, title, input, modifiers, group }) =>
      input
        ? [
            {
              id,
              title,
              input,
              modifiers: modifiers ?? ["command"],
              group,
            },
          ]
        : []
    )
  )
  for (const listener of listeners) listener()
}

native?.addListener("onCommand", ({ id }) => {
  snapshot.find((command) => command.id === id)?.run()
})

/** Whether this build has the native key commands. */
export const keyCommandsAvailable = Boolean(native)

/** All commands that apply now. */
export function useAllKeyCommands() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => snapshot
  )
}

/**
 * The commands for the Commands palette: those of the moment it opened.
 * The screen under the palette loses the focus, and with it its commands,
 * but it stays mounted, so they still run.
 */
let paletteCommands: KeyCommand[] = []

function setPaletteCommands() {
  paletteCommands = snapshot.filter((command) => !command.hideInPalette)
}

export function getPaletteCommands() {
  return paletteCommands
}

/** Open the Commands palette with the commands that apply now. */
export function openCommandPalette() {
  setPaletteCommands()
  router.push("/commands")
}

/** The text of a shortcut, like ⇧⌘F. */
export function shortcutLabel(
  command: Pick<KeyCommand, "input" | "modifiers">
) {
  const modifiers = command.modifiers ?? ["command"]
  const symbols: Record<KeyModifier, string> = {
    control: "⌃",
    alternate: "⌥",
    shift: "⇧",
    command: "⌘",
  }
  const keys: Record<string, string> = {
    escape: "esc",
    return: "↩\uFE0E",
    up: "↑",
    down: "↓",
    left: "←",
    right: "→",
    tab: "⇥",
    delete: "⌫",
  }
  if (!command.input) return ""
  const order: KeyModifier[] = ["control", "alternate", "shift", "command"]
  return `${order
    .filter((modifier) => modifiers.includes(modifier))
    .map((modifier) => symbols[modifier])
    .join("")}${keys[command.input] ?? command.input.toUpperCase()}`
}

function useRegister(scope: string, commands: KeyCommand[]) {
  const latest = useRef(commands)
  latest.current = commands
  const signature = commands
    .map(
      (command) =>
        `${command.id}|${command.title}|${command.input}|${(command.modifiers ?? []).join("+")}|${command.group}`
    )
    .join("\n")
  return useCallback(() => {
    scopes.set(
      scope,
      latest.current.map((command) => ({
        ...command,
        run: () =>
          latest.current.find((entry) => entry.id === command.id)?.run(),
      }))
    )
    publish()
    return () => {
      scopes.delete(scope)
      publish()
    }
    // The run functions come from `latest`; the menu changes with the
    // commands only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, signature])
}

/** Register commands while the component is mounted (app-wide commands). */
export function useKeyCommands(scope: string, commands: KeyCommand[]) {
  const register = useRegister(scope, commands)
  useEffect(() => register(), [register])
}

/** Register commands while the screen is focused (the screen on top). */
export function useScreenKeyCommands(scope: string, commands: KeyCommand[]) {
  const register = useRegister(scope, commands)
  useFocusEffect(register)
}
