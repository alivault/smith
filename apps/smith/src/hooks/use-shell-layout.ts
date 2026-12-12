import * as React from "react"

// The app shell has up to four columns: the left sidebar, the center column
// (the conversation), the file column (open files), and the right sidebar.
// This module divides the window width between them.
//
// - Each sidebar keeps the width that the user chose. When the columns do not
//   fit, the sidebars become narrower, but never narrower than their minimum.
//   The chosen widths stay stored, so the sidebars grow again when there is
//   room.
// - When the minimums of both sidebars and the center column do not fit, the
//   sidebar with less priority hides. The sidebar that the user opened or
//   resized last has priority.
// - When the left sidebar and the center column do not fit side by side, the
//   app uses the compact (mobile) layout.
//
// Open files show in the file column, between the conversation and the right
// sidebar (unless the user moved them to the sidebar). The column needs a
// wider conversation. When the four columns do not fit:
//
// 1. The right sidebar hides while a file is open (it has no narrow state).
//    When the user used the right sidebar after the file opened, the left
//    sidebar hides instead.
// 2. When the column still does not fit, the files show in the right sidebar.

export const SHELL_LEFT_MIN_WIDTH = 240
export const SHELL_CENTER_MIN_WIDTH = 440
export const SHELL_RIGHT_MIN_WIDTH = 240
// The conversation is wider next to the file column.
export const SHELL_CENTER_WITH_COLUMN_MIN_WIDTH = 480
export const SHELL_COLUMN_MIN_WIDTH = 360

// Below this window width, the app uses the compact layout. Tailwind uses the
// same value for the `md` breakpoint (`--breakpoint-md: 42.5rem` in
// styles.css). The compact check uses the same media query, so the `md:`
// classes and this module always agree. Keep the two values the same.
export const SHELL_COMPACT_MAX_WIDTH =
  SHELL_LEFT_MIN_WIDTH + SHELL_CENTER_MIN_WIDTH
const SHELL_COMPACT_MEDIA_QUERY = `(width < ${SHELL_COMPACT_MAX_WIDTH / 16}rem)`

export type ShellSide = "left" | "right"
/** What the user used last: a sidebar, or the file column (a file opened). */
export type ShellFocus = ShellSide | "column"

/** Where the user wants open files: in their own column or in the sidebar. */
export type FilePlacement = "column" | "sidebar"

export type ShellLayoutInput = {
  compact: boolean
  viewportWidth: number
  leftOpen: boolean
  leftWidth: number
  rightOpen: boolean
  /** The width of the right sidebar without files. */
  rightWidth: number
  rightMinWidth: number
  /** A file tab or a commit diff tab is open. */
  filesOpen: boolean
  filePlacement: FilePlacement
  /** The width of the right sidebar when it holds the files. */
  rightFilesWidth: number
  rightFilesMinWidth: number
  /** The chosen width of the file column. */
  columnWidth: number
  priority: ShellFocus
}

export type ShellLayout = {
  compact: boolean
  leftShown: boolean
  leftWidth: number
  leftMaxWidth: number
  rightShown: boolean
  rightWidth: number
  rightMaxWidth: number
  /** Where the open files show; "none" when no file is open. */
  files: "none" | "column" | "sidebar"
  /** The file column fits in the window (whatever the user chose). */
  columnFits: boolean
  columnWidth: number
  columnMaxWidth: number
  /** The right sidebar is open, but hides to give room to the file column. */
  rightFolded: boolean
}

function clamp(value: number, min: number, max: number) {
  if (max <= min) return Math.max(0, max)
  return Math.min(max, Math.max(min, value))
}

type SidebarsInput = Pick<
  ShellLayoutInput,
  "leftOpen" | "leftWidth" | "rightOpen" | "rightWidth" | "rightMinWidth"
> & { priority: ShellSide }
type SidebarsLayout = Pick<
  ShellLayout,
  | "leftShown"
  | "leftWidth"
  | "leftMaxWidth"
  | "rightShown"
  | "rightWidth"
  | "rightMaxWidth"
>

/** Divide `space` between the two sidebars. */
function solveSidebars(input: SidebarsInput, space: number): SidebarsLayout {
  const leftMin = Math.min(SHELL_LEFT_MIN_WIDTH, space)
  const rightMin = Math.min(input.rightMinWidth, space)
  const layout: SidebarsLayout = {
    leftShown: false,
    leftWidth: input.leftWidth,
    leftMaxWidth: space,
    rightShown: false,
    rightWidth: input.rightWidth,
    rightMaxWidth: space,
  }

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
      ? Math.round(clamp(input.rightWidth, rightMin, space))
      : input.rightWidth,
  }
}

/**
 * The layout with the file column, or undefined when the column does not
 * fit. The column keeps its width; the sidebars become narrower first.
 */
function solveColumnLayout(input: ShellLayoutInput) {
  const space = Math.max(
    0,
    input.viewportWidth - SHELL_CENTER_WITH_COLUMN_MIN_WIDTH
  )
  const leftNeed = input.leftOpen ? SHELL_LEFT_MIN_WIDTH : 0
  const rightNeed = input.rightOpen ? input.rightMinWidth : 0
  if (leftNeed + SHELL_COLUMN_MIN_WIDTH > space) return undefined

  let leftOpen = input.leftOpen
  let rightOpen = input.rightOpen
  if (rightOpen && leftNeed + SHELL_COLUMN_MIN_WIDTH + rightNeed > space) {
    // All four do not fit. The right sidebar hides, or the left one when the
    // right one has priority and fits beside the column.
    if (
      input.priority === "right" &&
      SHELL_COLUMN_MIN_WIDTH + rightNeed <= space
    )
      leftOpen = false
    else rightOpen = false
  }

  const columnMaxWidth = Math.max(
    SHELL_COLUMN_MIN_WIDTH,
    space -
      (leftOpen ? SHELL_LEFT_MIN_WIDTH : 0) -
      (rightOpen ? input.rightMinWidth : 0)
  )
  const columnWidth = Math.round(
    clamp(input.columnWidth, SHELL_COLUMN_MIN_WIDTH, columnMaxWidth)
  )
  const sidebars = solveSidebars(
    {
      ...input,
      leftOpen,
      rightOpen,
      priority: input.priority === "right" ? "right" : "left",
    },
    space - columnWidth
  )
  return {
    ...sidebars,
    columnWidth,
    columnMaxWidth,
    rightFolded: input.rightOpen && !sidebars.rightShown,
  }
}

export function solveShellLayout(input: ShellLayoutInput): ShellLayout {
  const compact = input.compact
  const columnLayout = compact ? undefined : solveColumnLayout(input)
  const columnFits = Boolean(columnLayout)
  if (columnLayout && input.filesOpen && input.filePlacement === "column") {
    return { compact, ...columnLayout, files: "column", columnFits }
  }

  // The files show in the right sidebar, which is wider for them.
  const filesInSidebar = input.filesOpen
  const space = Math.max(0, input.viewportWidth - SHELL_CENTER_MIN_WIDTH)
  const sidebarsInput: SidebarsInput = {
    ...input,
    // With the files in the right sidebar, a file that opened gives the
    // right sidebar priority.
    priority:
      input.priority === "column"
        ? filesInSidebar
          ? "right"
          : "left"
        : input.priority,
    rightWidth: filesInSidebar ? input.rightFilesWidth : input.rightWidth,
    rightMinWidth: filesInSidebar
      ? input.rightFilesMinWidth
      : input.rightMinWidth,
  }
  const sidebars = compact
    ? {
        leftShown: false,
        leftWidth: input.leftWidth,
        leftMaxWidth: space,
        rightShown: false,
        rightWidth: sidebarsInput.rightWidth,
        rightMaxWidth: space,
      }
    : solveSidebars(sidebarsInput, space)
  return {
    compact,
    ...sidebars,
    files: input.filesOpen ? "sidebar" : "none",
    columnFits,
    columnWidth: input.columnWidth,
    columnMaxWidth: columnLayout?.columnMaxWidth ?? input.columnWidth,
    rightFolded: false,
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
    left.files === right.files &&
    left.columnFits === right.columnFits &&
    left.columnWidth === right.columnWidth &&
    left.columnMaxWidth === right.columnMaxWidth &&
    left.rightFolded === right.rightFolded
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
  rightOpen: false,
  rightWidth: 320,
  rightMinWidth: SHELL_RIGHT_MIN_WIDTH,
  filesOpen: false,
  filePlacement: "column",
  rightFilesWidth: 840,
  rightFilesMinWidth: SHELL_RIGHT_MIN_WIDTH * 2,
  columnWidth: 480,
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
// both sidebars do not fit, the other sidebar hides. The file column gets
// priority when a file opens in it: then the right sidebar hides first.
export function focusShellSide(side: ShellFocus) {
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
