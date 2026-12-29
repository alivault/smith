import * as React from "react"

import { cn } from "@/lib/utils"

/** A line stays for at least this long; lines that end sooner are skipped. */
const LINE_MS = 500
/** As long as the `line-in` and `line-out` animations in `styles.css`. */
const ROLL_MS = 300

/**
 * Which line shows, and which one rolls out. It follows `target`, but never
 * faster than one line each `LINE_MS`, and then goes to the newest one.
 */
function useRollingLine(target: string) {
  const [state, setState] = React.useState<{
    shown: string
    leaving?: string
  }>({ shown: target })
  const { shown, leaving } = state
  const shownAtRef = React.useRef(0)

  React.useEffect(() => {
    shownAtRef.current = performance.now()
  }, [shown])

  React.useEffect(() => {
    if (shown === target) return
    const timer = window.setTimeout(
      () => setState({ shown: target, leaving: shown }),
      Math.max(0, shownAtRef.current + LINE_MS - performance.now())
    )
    return () => window.clearTimeout(timer)
  }, [shown, target])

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
  lineKey,
  renderLine,
}: {
  className?: string
  /** Whether a line can still be drawn. One that cannot goes at once. */
  exists: (key: string) => boolean
  lineKey: string
  renderLine: (key: string) => React.ReactNode
}) {
  const state = useRollingLine(lineKey)
  const shown = exists(state.shown) ? state.shown : lineKey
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
