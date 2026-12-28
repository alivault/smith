import * as React from "react"

import { cn } from "@/lib/utils"

/** As long as the `line-in` and `line-out` animations in `styles.css`. */
const ROLL_MS = 300

/**
 * Which line shows, and which one rolls out. A line stays for its hold time,
 * and then the next one of that moment comes: lines in between are skipped.
 */
function useRollingLine(
  nextLine: (shown?: string) => string,
  holdMs: (shown: string) => number
) {
  const [state, setState] = React.useState<{
    shown: string
    leaving?: string
  }>(() => ({ shown: nextLine() }))
  const { shown, leaving } = state
  const target = nextLine(shown)
  const hold = holdMs(shown)
  const shownAtRef = React.useRef(0)

  React.useEffect(() => {
    shownAtRef.current = performance.now()
  }, [shown])

  React.useEffect(() => {
    if (shown === target) return
    const timer = window.setTimeout(
      () => setState({ shown: target, leaving: shown }),
      Math.max(0, shownAtRef.current + hold - performance.now())
    )
    return () => window.clearTimeout(timer)
  }, [shown, target, hold])

  React.useEffect(() => {
    if (leaving === undefined) return
    const timer = window.setTimeout(() => setState({ shown }), ROLL_MS)
    return () => window.clearTimeout(timer)
  }, [leaving, shown])

  return state
}

/**
 * One line of text that shows the newest of many: a new line comes from below
 * and pushes the previous one out at the top.
 */
export function RollingLine({
  className,
  exists,
  nextLine,
  holdMs,
  renderLine,
}: {
  className?: string
  /** Whether a line can still be drawn. One that cannot goes at once. */
  exists: (key: string) => boolean
  /** The line to show after `shown`, or the first line. */
  nextLine: (shown?: string) => string
  /** How long a line stays at least. */
  holdMs: (shown: string) => number
  renderLine: (key: string) => React.ReactNode
}) {
  const state = useRollingLine(nextLine, holdMs)
  const shown = exists(state.shown) ? state.shown : nextLine()
  const leaving =
    state.leaving !== undefined &&
    state.leaving !== shown &&
    exists(state.leaving)
      ? state.leaving
      : undefined
  // By key, so the line that leaves is the element that showed before.
  const lines = leaving === undefined ? [shown] : [leaving, shown]

  return (
    <span
      data-slot="rolling-line"
      className={cn("grid min-w-0 overflow-hidden", className)}
    >
      {lines.map((key) => (
        <span
          key={key}
          aria-hidden={key === leaving || undefined}
          className={cn(
            "col-start-1 row-start-1 min-w-0",
            leaving !== undefined &&
              (key === leaving
                ? "animate-line-out motion-reduce:hidden"
                : "animate-line-in motion-reduce:animate-none")
          )}
        >
          {renderLine(key)}
        </span>
      ))}
    </span>
  )
}
