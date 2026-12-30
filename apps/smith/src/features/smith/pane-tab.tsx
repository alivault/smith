import * as React from "react"
import { GlobeIcon, XIcon } from "lucide-react"

import { cn } from "@/lib/utils"

/**
 * The parts of a tab that the strip of the right sidebar and the tab row of
 * the mobile layout share.
 */

type TabMouseHandlers = Pick<
  React.DOMAttributes<HTMLDivElement>,
  "onAuxClick" | "onMouseDown"
>

/**
 * The handlers of a tab that a click with the middle button closes, as in a
 * browser. `others` are the handlers that the tab has already.
 */
export function closeOnMiddleClick(
  onClose: (() => void) | undefined,
  others: TabMouseHandlers = {}
): TabMouseHandlers {
  // The events of the tab's open menu also bubble to it in React.
  const closes = (event: React.MouseEvent<HTMLDivElement>) =>
    event.button === 1 && event.currentTarget.contains(event.target as Node)
  return {
    onMouseDown: (event) => {
      others.onMouseDown?.(event)
      // Else the strip starts to scroll with the pointer on Windows.
      if (closes(event)) event.preventDefault()
    },
    onAuxClick: (event) => {
      others.onAuxClick?.(event)
      if (!closes(event)) return
      event.preventDefault()
      onClose?.()
    },
  }
}

// The close button of a tab shows on hover (and keyboard focus) only. Its
// space stays, so the tab does not change width.
export const TAB_CLOSE_BUTTON_CLASS =
  "mr-1 inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground opacity-0 group-hover/tab:opacity-100 group-hover/file-tab:opacity-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100 pointer-coarse:opacity-100"

/** As the rows of the sidebar: a tab under the pointer is dimmer. */
export function tabStateClass(active: boolean) {
  return active
    ? "bg-muted text-foreground"
    : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
}

// In the mobile row, the pill stays 32 px high and the tap area is 44 px.
// For a tab that is one button:
const TAB_TOUCH_CLASS =
  "relative before:absolute before:inset-x-0 before:-inset-y-1.5"
// For the select button and the close button inside a tab:
export const TAB_TOUCH_SELECT_CLASS =
  "relative h-full before:absolute before:inset-x-0 before:-inset-y-[7px]"
export const TAB_TOUCH_CLOSE_CLASS =
  "relative opacity-100 before:absolute before:-inset-x-1 before:-inset-y-3.5"

// The mobile tab row: the element that scrolls.
const TAB_ROW_SELECTOR = "[data-tab-row]"
// The "+" button sticks to the right end of the row and covers this much.
const TAB_ROW_END_COVER = 48
// The icon of the Conversation sticks to the left end, with a fade.
const TAB_ROW_START_GAP = 56
// The gradient at the left end of the tabs of a pane (`w-8`).
const STRIP_START_FADE = 32

/**
 * Scroll the row so that the tab shows, and the "+" does not cover it.
 * `startGap`: the space that stays at the left of the tab.
 */
export function revealTabInRow(
  tab: HTMLElement,
  row = tab.closest<HTMLElement>(TAB_ROW_SELECTOR),
  startGap = TAB_ROW_START_GAP
) {
  if (!row) return
  const rowRect = row.getBoundingClientRect()
  const tabRect = tab.getBoundingClientRect()
  const start = rowRect.left + startGap
  const end = rowRect.right - TAB_ROW_END_COVER
  const delta =
    tabRect.left < start
      ? tabRect.left - start
      : tabRect.right > end
        ? // A tab wider than the row shows its start.
          Math.min(tabRect.right - end, tabRect.left - start)
        : 0
  if (Math.abs(delta) >= 1) row.scrollBy({ left: delta, behavior: "smooth" })
}

/** Scroll the tabs of a pane so that one of them shows. */
export function revealTabInStrip(strip: HTMLElement, item: string) {
  const tab = [...strip.querySelectorAll<HTMLElement>("[data-tab-item]")].find(
    (candidate) => candidate.dataset.tabItem === item
  )
  if (tab) revealTabInRow(tab, strip, STRIP_START_FADE)
}

/**
 * A ref for a tab of the mobile row. The row scrolls to the tab when the tab
 * becomes the selected one, also when a new tab starts as the selected one.
 */
export function useRevealTabInRow(active: boolean, enabled: boolean) {
  const ref = React.useRef<HTMLElement | null>(null)
  React.useEffect(() => {
    if (enabled && active && ref.current) revealTabInRow(ref.current)
  }, [active, enabled])
  return ref
}

/** The icon of the Browser tab: the icon of the page, or a globe. */
export function BrowserTabIcon({ favicon }: { favicon?: string }) {
  return favicon ? (
    <img
      src={favicon}
      alt=""
      className="size-4 shrink-0 rounded-[3px] object-contain"
    />
  ) : (
    <GlobeIcon />
  )
}

/** A number and a dot after the label of a tab. */
export type TabIndicator = {
  /** For screen readers. */
  label: string
  count?: number
  /** Green: something runs, as the dots of jobs elsewhere. False: no dot. */
  dot?: "blue" | "green" | false
}

function PaneTabIndicator({ label, count, dot = "blue" }: TabIndicator) {
  return (
    <span role="img" aria-label={label} className="flex items-center">
      {count ? (
        <span className="ml-1.5 text-xs font-normal text-muted-foreground tabular-nums">
          {count}
        </span>
      ) : null}
      {dot ? (
        <span
          className={cn(
            "ml-1.5 size-1.5 rounded-full",
            dot === "green" ? "bg-success" : "bg-primary"
          )}
        />
      ) : null}
    </span>
  )
}

/**
 * A tab with an icon and a label, for example "± Changes". With `onClose`
 * it has a close button. `touch` is for the mobile row: a 44 px tap area,
 * and the close button shows on the selected tab only (there is no hover).
 * The other props go to the root element (a context menu uses them).
 */
export function PaneTab({
  active,
  extra,
  icon,
  indicator,
  label,
  onClose,
  onSelect,
  ref: rootRef,
  touch = false,
  ...rootProps
}: {
  active: boolean
  /** Shown after the label, for example the changed file count. */
  extra?: React.ReactNode
  /** A 16 px icon before the label. */
  icon?: React.ReactNode
  indicator?: TabIndicator
  label: string
  onClose?: () => void
  onSelect: () => void
  touch?: boolean
} & Omit<React.ComponentProps<"div">, "children" | "onSelect">) {
  const revealRef = useRevealTabInRow(active, touch)
  const ref = (element: HTMLElement | null) => {
    revealRef.current = element
    if (typeof rootRef === "function") rootRef(element as HTMLDivElement)
    else if (rootRef) rootRef.current = element as HTMLDivElement
  }
  const content = (
    <>
      {icon}
      {label}
      {extra}
      {indicator ? <PaneTabIndicator {...indicator} /> : null}
    </>
  )
  const showClose = Boolean(onClose) && (!touch || active)

  if (!onClose) {
    return (
      <button
        ref={ref}
        type="button"
        aria-pressed={active}
        className={cn(
          "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-transparent px-2.5 text-sm font-medium transition-colors select-none [&_svg]:size-4 [&_svg]:shrink-0",
          tabStateClass(active),
          touch && TAB_TOUCH_CLASS
        )}
        onClick={onSelect}
      >
        {content}
      </button>
    )
  }

  return (
    <div
      {...rootProps}
      {...closeOnMiddleClick(onClose, rootProps)}
      ref={ref}
      className={cn(
        "group/tab inline-flex h-8 shrink-0 items-center rounded-md border border-transparent text-sm font-medium transition-colors",
        tabStateClass(active),
        touch && "select-none",
        rootProps.className
      )}
    >
      <button
        type="button"
        aria-pressed={active}
        className={cn(
          "inline-flex items-center gap-1.5 pl-2.5 [&_svg]:size-4 [&_svg]:shrink-0",
          showClose ? "pr-1.5" : "pr-2.5",
          touch && TAB_TOUCH_SELECT_CLASS
        )}
        onClick={onSelect}
      >
        {content}
      </button>
      {showClose ? (
        <button
          type="button"
          aria-label={`Close ${label}`}
          className={cn(TAB_CLOSE_BUTTON_CLASS, touch && TAB_TOUCH_CLOSE_CLASS)}
          onClick={onClose}
        >
          <XIcon className="size-3" />
        </button>
      ) : null}
    </div>
  )
}
