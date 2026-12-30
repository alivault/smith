/**
 * The size of the context at each reply, with a line at each compaction. The
 * steps are replies, not hours: a night without work takes no space.
 *
 * The drawing stretches with its box, so its text is HTML beside it.
 */
import * as React from "react"

import {
  axisSteps,
  contextClimbs,
  shortTokens,
  type ContextHistory,
} from "@/features/smith/agent/context-report"
import { dayTime } from "@/features/smith/agent/day-time"
import { cn } from "@/lib/utils"

/** The units of the drawing. They have nothing to do with pixels. */
const WIDTH = 1000
const HEIGHT = 100
/** With more climbs, the lines would hide the chart: only the shapes show. */
const MAX_LINES = 40

export function ContextChart({
  history: { compactions, points },
  onOpen,
}: {
  history: ContextHistory
  /** Show the reply in the conversation. */
  onOpen: (entryId: string) => void
}) {
  const [found, setFound] = React.useState<number | null>(null)
  const plotRef = React.useRef<HTMLDivElement>(null)
  const steps = axisSteps(Math.max(...points.map(([, , tokens]) => tokens)))
  const top = steps[steps.length - 1]
  const last = points.length - 1
  const x = (index: number) => (index / Math.max(1, last)) * WIDTH
  const y = (tokens: number) => HEIGHT - (tokens / top) * HEIGHT
  const climbs = contextClimbs({ compactions, points })
  const dense = climbs.length > MAX_LINES
  // New points can come while the pointer rests.
  const at = found === null ? null : Math.min(found, last)
  const point = at === null ? undefined : points[at]

  const indexAt = (clientX: number) => {
    const box = plotRef.current?.getBoundingClientRect()
    if (!box?.width) return null
    const share = (clientX - box.left) / box.width
    return Math.round(Math.min(1, Math.max(0, share)) * last)
  }

  return (
    <div className="pl-9">
      <div
        ref={plotRef}
        role="slider"
        tabIndex={0}
        aria-label="Context at each reply"
        aria-valuemin={1}
        aria-valuemax={points.length}
        aria-valuenow={(at ?? last) + 1}
        aria-valuetext={(({ 1: time, 2: tokens }) =>
          `${shortTokens(tokens)} tokens, ${dayTime(time)}`)(
          point ?? points[last]
        )}
        data-context-chart
        className="relative h-36 cursor-pointer touch-pan-y rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        onPointerMove={(event) => setFound(indexAt(event.clientX))}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") setFound(null)
        }}
        onBlur={() => setFound(null)}
        onPointerDown={(event) => {
          if (event.pointerType === "mouse") return
          // A finger first shows a place; a tap on the same place opens it.
          const index = indexAt(event.clientX)
          event.currentTarget.dataset.again = String(
            index !== null &&
              at !== null &&
              Math.abs(x(index) - x(at)) < WIDTH / 25
          )
          if (event.currentTarget.dataset.again !== "true") setFound(index)
        }}
        onClick={(event) => {
          if (event.currentTarget.dataset.again === "false") return
          if (point) onOpen(point[0])
        }}
        onKeyDown={(event) => {
          const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
          if (step) {
            event.preventDefault()
            setFound(Math.min(last, Math.max(0, (at ?? last) + step)))
          } else if (event.key === "Enter" && point) onOpen(point[0])
        }}
      >
        {steps.map((step) => (
          <div
            key={step}
            aria-hidden="true"
            className="absolute inset-x-0 h-(--line-width) bg-border"
            style={{ top: `${y(step)}%` }}
          >
            <span className="absolute top-0 right-full mr-2 -translate-y-1/2 text-[11px] text-muted-foreground tabular-nums">
              {step === 0 ? "0" : shortTokens(step)}
            </span>
          </div>
        ))}
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          className="absolute inset-0 size-full overflow-visible"
        >
          {climbs.map(({ points: climb, start }) => {
            const line = climb
              .map(
                ([, , tokens], index) =>
                  `${x(start + index).toFixed(1)},${y(tokens).toFixed(2)}`
              )
              .join("L")
            return (
              <React.Fragment key={start}>
                <path
                  d={`M${x(start).toFixed(1)},${HEIGHT}L${line}L${x(start + climb.length - 1).toFixed(1)},${HEIGHT}Z`}
                  className={dense ? "fill-primary/60" : "fill-primary/20"}
                />
                {dense ? null : (
                  <path
                    d={`M${line}`}
                    vectorEffect="non-scaling-stroke"
                    strokeLinejoin="round"
                    className="fill-none stroke-(--primary-text) [stroke-width:1.5px]"
                  />
                )}
              </React.Fragment>
            )
          })}
          {(dense ? [] : climbs.slice(1)).map(({ start }) => (
            <line
              key={start}
              data-context-compaction
              x1={x(start - 0.5)}
              x2={x(start - 0.5)}
              y1={0}
              y2={HEIGHT}
              vectorEffect="non-scaling-stroke"
              className="stroke-amber-500/80 [stroke-width:1px] [stroke-dasharray:3_3]"
            />
          ))}
        </svg>
        {point && at !== null ? (
          <>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute size-2 -translate-1/2 rounded-full bg-(--primary-text) ring-2 ring-background"
              style={{
                left: `${x(at) / 10}%`,
                top: `${y(point[2])}%`,
              }}
            />
            <span
              data-context-point
              className={cn(
                "pointer-events-none absolute bottom-full z-10 mb-1 rounded-md bg-tooltip px-2 py-1 text-xs whitespace-nowrap text-tooltip-foreground tabular-nums shadow-sm",
                // It stays inside the pane at both ends.
                x(at) < WIDTH * 0.25
                  ? "left-0"
                  : x(at) > WIDTH * 0.75
                    ? "right-0"
                    : "-translate-x-1/2"
              )}
              style={
                x(at) < WIDTH * 0.25 || x(at) > WIDTH * 0.75
                  ? undefined
                  : { left: `${x(at) / 10}%` }
              }
            >
              <strong className="font-semibold">{shortTokens(point[2])}</strong>
              {` · ${dayTime(point[1])}`}
            </span>
          </>
        ) : null}
      </div>
      <div className="mt-1.5 flex justify-between gap-3 text-[11px] text-muted-foreground tabular-nums">
        <span>{dayTime(points[0][1])}</span>
        <span>{dayTime(points[last][1])}</span>
      </div>
    </div>
  )
}
