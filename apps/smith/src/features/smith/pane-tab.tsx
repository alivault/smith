import * as React from "react"
import { GlobeIcon, XIcon } from "lucide-react"

import { cn } from "@/lib/utils"

type TabMouseHandlers = Pick<
  React.DOMAttributes<HTMLDivElement>,
  "onAuxClick" | "onMouseDown"
>

export function closeOnMiddleClick(
  onClose: (() => void) | undefined,
  others: TabMouseHandlers = {}
): TabMouseHandlers {
  const closes = (event: React.MouseEvent<HTMLDivElement>) =>
    event.button === 1 && event.currentTarget.contains(event.target as Node)
  return {
    onMouseDown: (event) => {
      others.onMouseDown?.(event)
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

export const TAB_CLOSE_BUTTON_CLASS =
  "mr-1 inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground opacity-0 group-hover/tab:opacity-100 group-hover/file-tab:opacity-100 hover:bg-muted hover:text-foreground focus-visible:opacity-100 pointer-coarse:opacity-100"

export function tabStateClass(active: boolean) {
  return active
    ? "bg-muted text-foreground"
    : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
}

const TAB_TOUCH_CLASS =
  "relative before:absolute before:inset-x-0 before:-inset-y-1.5"
export const TAB_TOUCH_SELECT_CLASS =
  "relative h-full before:absolute before:inset-x-0 before:-inset-y-[7px]"
export const TAB_TOUCH_CLOSE_CLASS =
  "relative opacity-100 before:absolute before:-inset-x-1 before:-inset-y-3.5"

const TAB_ROW_SELECTOR = "[data-tab-row]"
const TAB_ROW_END_COVER = 48
const TAB_ROW_START_GAP = 56
const STRIP_START_FADE = 32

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
        ? Math.min(tabRect.right - end, tabRect.left - start)
        : 0
  if (Math.abs(delta) >= 1) row.scrollBy({ left: delta, behavior: "smooth" })
}

export function revealTabInStrip(strip: HTMLElement, item: string) {
  const tab = [...strip.querySelectorAll<HTMLElement>("[data-tab-item]")].find(
    (candidate) => candidate.dataset.tabItem === item
  )
  if (tab) revealTabInRow(tab, strip, STRIP_START_FADE)
}

export function useRevealTabInRow(active: boolean, enabled: boolean) {
  const ref = React.useRef<HTMLElement | null>(null)
  React.useEffect(() => {
    if (enabled && active && ref.current) revealTabInRow(ref.current)
  }, [active, enabled])
  return ref
}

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

export type TabIndicator = {
  label: string
  count?: number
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
  extra?: React.ReactNode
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
