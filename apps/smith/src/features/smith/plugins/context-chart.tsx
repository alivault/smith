import * as React from "react"

import {
  contextAxis,
  contextClimbs,
  shortTokens,
  type ContextHistory,
  type ContextReport,
} from "@/features/smith/agent/context-report"
import { dayTime } from "@/features/smith/agent/day-time"
import { cn } from "@/lib/utils"

const WIDTH = 1000
const HEIGHT = 100
const MAX_LINES = 40
const LABEL_GAP = HEIGHT * 0.12

export function ContextChart({
  history: { compactions, points },
  onOpen,
  report: { compactAt, contextWindow },
}: {
  history: ContextHistory
  onOpen: (entryId: string) => void
  report: ContextReport
}) {
  const [found, setFound] = React.useState<number | null>(null)
  const plotRef = React.useRef<HTMLDivElement>(null)
  const { lines, top } = contextAxis({
    compactAt,
    contextWindow,
    highest: Math.max(...points.map(([, , tokens]) => tokens)),
  })
  const last = points.length - 1
  const x = (index: number) => (index / Math.max(1, last)) * WIDTH
  const y = (tokens: number) => HEIGHT - (tokens / top) * HEIGHT
  const climbs = contextClimbs({ compactions, points })
  const dense = climbs.length > MAX_LINES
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
        className="relative h-44 cursor-pointer touch-pan-y rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        onPointerMove={(event) => setFound(indexAt(event.clientX))}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") setFound(null)
        }}
        onBlur={() => setFound(null)}
        onPointerDown={(event) => {
          if (event.pointerType === "mouse") return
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
        {lines.map((tokens) => {
          const compacts = tokens === compactAt
          const hasRoom =
            compacts ||
            compactAt === undefined ||
            Math.abs(y(tokens) - y(compactAt)) > LABEL_GAP
          return (
            <div
              key={tokens}
              aria-hidden="true"
              data-context-limit={compacts || undefined}
              className={cn(
                "absolute inset-x-0 h-(--line-width)",
                !compacts && "bg-border"
              )}
              style={{ top: `${y(tokens)}%` }}
            >
              {hasRoom ? (
                <span
                  className={cn(
                    "absolute top-0 right-full mr-2 -translate-y-1/2 text-[11px] tabular-nums",
                    compacts
                      ? "font-medium text-amber-700 dark:text-amber-400"
                      : "text-muted-foreground"
                  )}
                >
                  {shortTokens(tokens)}
                </span>
              ) : null}
            </div>
          )
        })}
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
              y1={y(points[start - 1][2])}
              y2={HEIGHT}
              vectorEffect="non-scaling-stroke"
              className="stroke-amber-500/80 [stroke-width:1px] [stroke-dasharray:3_3]"
            />
          ))}
          {compactAt === undefined ? null : (
            <line
              x1={0}
              x2={WIDTH}
              y1={y(compactAt)}
              y2={y(compactAt)}
              vectorEffect="non-scaling-stroke"
              className="stroke-amber-500 [stroke-width:1px]"
            />
          )}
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
            <div className="@container pointer-events-none absolute inset-x-0 bottom-full z-10 mb-1">
              <div
                data-context-point
                className="w-fit rounded-md bg-tooltip px-2 py-1 text-xs whitespace-nowrap text-tooltip-foreground tabular-nums shadow-sm"
                style={{
                  transform: `translateX(clamp(0px, ${x(at) / 10}cqw - 50%, 100cqw - 100%))`,
                }}
              >
                <strong className="font-semibold">
                  {shortTokens(point[2])}
                </strong>
                {` · ${dayTime(point[1])}`}
              </div>
            </div>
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
