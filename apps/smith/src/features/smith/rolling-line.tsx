import * as React from "react"

import { cn } from "@/lib/utils"

const LINE_MS = 500
const ROLL_MS = 300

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

export function RollingLine({
  className,
  exists,
  lineKey,
  renderLine,
}: {
  className?: string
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
