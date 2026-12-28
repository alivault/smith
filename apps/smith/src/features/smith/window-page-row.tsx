import * as React from "react"

import { MessageCircleQuestionIcon } from "lucide-react"

import { Spinner } from "@/components/ui/spinner"
import { TitleTooltip } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

/**
 * The line of a list in a window page (Projects, Machines). It opens in
 * place, and the arrow keys go over the lines.
 */
export function WindowPageRow({
  isOpen,
  className,
  ...props
}: React.ComponentProps<"div"> & { isOpen: boolean }) {
  return (
    <div
      data-page-row
      className={cn(
        "group/row @container relative flex h-10 items-center gap-3 rounded-md pr-1 pl-2 hover:bg-muted/50",
        isOpen && "bg-muted/50",
        className
      )}
      {...props}
    />
  )
}

/** The name in the line. It covers the line; other buttons are above it. */
export function WindowPageRowToggle({
  isOpen,
  ...props
}: Omit<React.ComponentProps<"button">, "className"> & { isOpen: boolean }) {
  return (
    <button
      type="button"
      data-page-row-toggle
      aria-expanded={isOpen}
      className="min-w-0 truncate text-left font-medium outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
      {...props}
    />
  )
}

/** The buttons at the end of the line, on hover; a touch screen has them. */
export const PAGE_ROW_ACTIONS_CLASS =
  "z-1 flex opacity-0 group-hover/row:opacity-100 group-has-focus-visible/row:opacity-100 has-data-popup-open:opacity-100 [@media(hover:none)]:opacity-100"

const STATUSES = [
  {
    status: "waiting",
    icon: <MessageCircleQuestionIcon className="size-3.5" />,
    title: "waiting for you",
    className: "text-amber-600 dark:text-amber-500",
  },
  {
    status: "working",
    icon: <Spinner size="xs" />,
    title: "working",
    className: undefined,
  },
  {
    status: "done",
    icon: <span className="size-2 rounded-full bg-primary" />,
    title: "done",
    className: undefined,
  },
] as const

/**
 * The agents that wait, work, or are done and unread. Each state has its own
 * place, so it is at the same position in all lines; a narrow line has no
 * space for empty places.
 */
export function AgentStatusCounts({
  counts,
}: {
  counts: Record<(typeof STATUSES)[number]["status"], number>
}) {
  return (
    <span className="flex shrink-0 items-center gap-3 text-xs @lg:gap-1">
      {STATUSES.map(({ status, icon, title, className }) => {
        const count = counts[status]
        return (
          <span key={status} className="empty:hidden @lg:w-9 @lg:empty:block">
            {count > 0 ? (
              <TitleTooltip title={`${count} ${title}`}>
                <span
                  role="img"
                  aria-label={`${count} ${title}`}
                  data-agent-status={status}
                  className={cn(
                    "relative flex items-center gap-1 tabular-nums",
                    className
                  )}
                >
                  {icon}
                  {count}
                </span>
              </TitleTooltip>
            ) : null}
          </span>
        )
      })}
    </span>
  )
}

/**
 * The lines of the page that shows, for the focus. `within` adds what can
 * have the focus in an open row.
 */
export function pageRowButtons(within?: string) {
  const rows = ["[data-page-row-toggle]", ...(within ? [within] : [])]
  return Array.from(
    document.querySelectorAll<HTMLElement>(
      rows.map((row) => `[data-window-page] ${row}`).join()
    )
  )
}

/** The arrow keys, Home and End go over `rows` (`pageRowButtons`). */
export function movePageRowFocus(
  event: React.KeyboardEvent<HTMLElement>,
  rows: Array<HTMLElement>
) {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  const target = event.target as HTMLElement
  // A menu is in the React tree of the page, but not in its element.
  if (!event.currentTarget.contains(target)) return
  if (target.closest("input") && event.key !== "ArrowDown") return
  const row = target.closest("[data-page-row]")
  const current = rows.findIndex(
    (element) =>
      element === target ||
      (!rows.includes(target) && row?.contains(element) === true)
  )
  const next = {
    ArrowDown: Math.min(current + 1, rows.length - 1),
    ArrowUp: current < 0 ? rows.length - 1 : Math.max(current - 1, 0),
    Home: 0,
    End: rows.length - 1,
  }[event.key]
  if (next === undefined) return
  event.preventDefault()
  event.stopPropagation()
  rows[next]?.focus()
}
