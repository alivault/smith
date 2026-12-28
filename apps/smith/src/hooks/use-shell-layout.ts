import * as React from "react"

// This module divides the window width between the left sidebar and the area
// with the panes: the conversation, and the panes beside it in a row ("right"
// here, also when they are at its left). See right-sidebar-layout.ts.
//
// - The left sidebar and the panes keep the width that the user chose. When
//   they do not fit, they become narrower, but never narrower than their
//   minimum. The chosen widths stay stored, so they grow again when there is
//   room.
// - When the minimums of both and of the conversation do not fit, the one
//   with less priority hides. The one that the user opened or resized last
//   has priority. Without room for all panes, one pane shows alone.
// - A left sidebar that does not show can leave an icon strip. The strip
//   takes its width from the panes, not from the conversation.
// - When the left sidebar and the conversation do not fit side by side, the
//   app uses the compact (mobile) layout.

export const SHELL_LEFT_MIN_WIDTH = 240
export const SHELL_CENTER_MIN_WIDTH = 440

// Below this window width, the app uses the compact layout. Tailwind uses the
// same value for the `md` breakpoint (`--breakpoint-md: 42.5rem` in
// styles.css). The compact check uses the same media query, so the `md:`
// classes and this module always agree. Keep the two values the same.
export const SHELL_COMPACT_MAX_WIDTH =
  SHELL_LEFT_MIN_WIDTH + SHELL_CENTER_MIN_WIDTH
const SHELL_COMPACT_MEDIA_QUERY = `(width < ${SHELL_COMPACT_MAX_WIDTH / 16}rem)`

export type ShellSide = "left" | "right"

export type ShellLayoutInput = {
  compact: boolean
  viewportWidth: number
  leftOpen: boolean
  leftWidth: number
  /** What stays of a left sidebar that does not show: the icon strip, or 0. */
  leftCollapsedWidth: number
  /** There are panes to show together. */
  rightOpen: boolean
  rightWidth: number
  rightMinWidth: number
  priority: ShellSide
}

export type ShellLayout = {
  compact: boolean
  leftShown: boolean
  leftWidth: number
  leftMaxWidth: number
  rightShown: boolean
  rightWidth: number
  rightMaxWidth: number
  /** The width of the area with all panes. */
  panesWidth: number
}

function clamp(value: number, min: number, max: number) {
  if (max <= min) return Math.max(0, max)
  return Math.min(max, Math.max(min, value))
}

export function solveShellLayout(input: ShellLayoutInput): ShellLayout {
  const columns = solveColumns(input)
  const left = columns.leftShown ? columns.leftWidth : input.leftCollapsedWidth
  return { ...columns, panesWidth: Math.max(0, input.viewportWidth - left) }
}

function solveColumns(
  input: ShellLayoutInput
): Omit<ShellLayout, "panesWidth"> {
  const compact = input.compact
  // The width that the sidebars can use together.
  const space = Math.max(0, input.viewportWidth - SHELL_CENTER_MIN_WIDTH)
  // The width for the right sidebar next to the strip.
  const stripSpace = Math.max(0, space - input.leftCollapsedWidth)
  const leftMin = Math.min(SHELL_LEFT_MIN_WIDTH, space)
  const rightMin = Math.min(input.rightMinWidth, space)
  const layout: Omit<ShellLayout, "panesWidth"> = {
    compact,
    leftShown: false,
    leftWidth: input.leftWidth,
    leftMaxWidth: space,
    rightShown: false,
    rightWidth: input.rightWidth,
    rightMaxWidth: stripSpace,
  }
  if (compact) return layout

  let leftShown = input.leftOpen
  let rightShown = input.rightOpen
  if (leftShown && rightShown && leftMin + rightMin > space) {
    // The minimums do not fit. Hide the sidebar with less priority.
    if (input.priority === "left") rightShown = false
    else leftShown = false
  }

  if (leftShown && rightShown) {
    const priorityPreferred =
      input.priority === "left" ? input.leftWidth : input.rightWidth
    const otherPreferred =
      input.priority === "left" ? input.rightWidth : input.leftWidth
    const otherMin = input.priority === "left" ? rightMin : leftMin
    const deficit = Math.max(0, priorityPreferred + otherPreferred - space)
    // The sidebar with less priority becomes narrower first.
    const otherWidth = Math.max(otherMin, otherPreferred - deficit)
    const priorityWidth = Math.min(priorityPreferred, space - otherWidth)
    const leftWidth = input.priority === "left" ? priorityWidth : otherWidth
    const rightWidth = input.priority === "left" ? otherWidth : priorityWidth
    return {
      ...layout,
      leftShown,
      leftWidth: Math.round(leftWidth),
      // The sidebar with priority can grow until the other one is at its
      // minimum: a drag makes the other sidebar narrower. The other one can
      // grow only into the free space.
      leftMaxWidth:
        input.priority === "left"
          ? Math.max(leftMin, space - rightMin)
          : Math.max(leftMin, space - rightWidth),
      rightShown,
      rightWidth: Math.round(rightWidth),
      rightMaxWidth:
        input.priority === "right"
          ? Math.max(rightMin, space - leftMin)
          : Math.max(rightMin, space - leftWidth),
    }
  }

  return {
    ...layout,
    leftShown,
    leftWidth: leftShown
      ? Math.round(clamp(input.leftWidth, leftMin, space))
      : input.leftWidth,
    rightShown,
    rightWidth: rightShown
      ? Math.round(clamp(input.rightWidth, rightMin, stripSpace))
      : input.rightWidth,
  }
}

function sameShellLayout(left: ShellLayout, right: ShellLayout) {
  return (
    left.compact === right.compact &&
    left.leftShown === right.leftShown &&
    left.leftWidth === right.leftWidth &&
    left.leftMaxWidth === right.leftMaxWidth &&
    left.rightShown === right.rightShown &&
    left.rightWidth === right.rightWidth &&
    left.rightMaxWidth === right.rightMaxWidth &&
    left.panesWidth === right.panesWidth
  )
}

function readViewportWidth() {
  return typeof window === "undefined" ? 1200 : window.innerWidth
}

const compactMediaQuery =
  typeof window === "undefined"
    ? null
    : window.matchMedia(SHELL_COMPACT_MEDIA_QUERY)

let shellLayoutInput: ShellLayoutInput = {
  compact: compactMediaQuery?.matches ?? false,
  viewportWidth: readViewportWidth(),
  leftOpen: true,
  leftWidth: 320,
  leftCollapsedWidth: 0,
  rightOpen: false,
  rightWidth: 320,
  // The panes set the width and its minimum when they show.
  rightMinWidth: 0,
  priority: "left",
}
let shellLayout = solveShellLayout(shellLayoutInput)
const shellLayoutListeners = new Set<() => void>()

export function getShellLayout() {
  return shellLayout
}

export function updateShellLayout(patch: Partial<ShellLayoutInput>) {
  let changed = false
  for (const key of Object.keys(patch) as Array<keyof ShellLayoutInput>) {
    if (patch[key] !== undefined && patch[key] !== shellLayoutInput[key]) {
      changed = true
      break
    }
  }
  if (!changed) return

  shellLayoutInput = { ...shellLayoutInput, ...patch }
  const nextLayout = solveShellLayout(shellLayoutInput)
  if (sameShellLayout(shellLayout, nextLayout)) return

  shellLayout = nextLayout
  for (const listener of shellLayoutListeners) listener()
}

// Give a sidebar priority, for example when the user opens or resizes it. If
// both sidebars do not fit, the other sidebar hides.
export function focusShellSide(side: ShellSide) {
  updateShellLayout({ priority: side })
}

function updateShellViewport() {
  updateShellLayout({
    compact: compactMediaQuery?.matches ?? false,
    viewportWidth: readViewportWidth(),
  })
}

if (typeof window !== "undefined") {
  window.addEventListener("resize", updateShellViewport)
  compactMediaQuery?.addEventListener("change", updateShellViewport)
}

function subscribeShellLayout(listener: () => void) {
  shellLayoutListeners.add(listener)
  return () => {
    shellLayoutListeners.delete(listener)
  }
}

export function useShellLayout<T>(selector: (layout: ShellLayout) => T): T {
  return React.useSyncExternalStore(
    subscribeShellLayout,
    () => selector(shellLayout),
    () => selector(shellLayout)
  )
}
