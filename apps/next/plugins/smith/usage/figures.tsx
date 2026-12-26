import type { WorkspaceId } from "@earendil-works/pi-roam/v1"
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness"
import {
  type AssistantMessage,
  componentOf,
  plugin,
  Popover,
  usePopup,
} from "@earendil-works/pi-roam/v1/web"
import type { ReactNode } from "react"
import { useLevels } from "../context/index.tsx"
import { formatTokens } from "../context/levels.ts"
import { openPlaceSettings } from "../settings/open.ts"
import { ChevronRightIcon } from "../ui/icons.ts"
import { cn } from "../ui/utils.ts"
import { PageLink, round, useUsage, Windows } from "./index.tsx"
import styles from "./usage.module.css"
import { passed, shownWindows, usedNow } from "./windows.ts"

type Usage = AssistantMessage["usage"]
type Shown = {
  session: WorkspaceId
  choice: ModelChoice | null | undefined
  /** The context in tokens. Unknown while older messages aren't loaded. */
  context: number | undefined
  size: number | null | undefined
  last: Usage | undefined
  spent: Usage | undefined
  loading: boolean
}
// From lib/conversation-patch.mjs, in place of the host's three figures.
const Token = plugin("alivault.smith").component<Shown>("figures")

type Meter = {
  key: string
  label: string
  percent: number | undefined
  /** Where compaction starts, or how much of the time has passed. */
  mark: number | undefined
  tone: "primary" | "warning" | "destructive"
}
const colors = {
  primary: "var(--smith-primary)",
  warning: "var(--smith-warning)",
  destructive: "var(--smith-destructive)",
}
const money = (value: number) =>
  value > 0 && value < 0.01 ? "<$0.01" : `$${value.toFixed(2)}`

/** One control for everything that fills up: context, limits and cost. */
function Figures({
  session,
  choice,
  context,
  size,
  last,
  spent,
  loading,
}: Shown) {
  const level = useLevels(session, size)
  const usage = useUsage(session, "own", choice?.provider)
  const popup = usePopup()
  const now = usage?.now ?? Date.now()
  const answer = usage?.answer
  const share =
    size && context !== undefined
      ? Math.min(100, (context / size) * 100)
      : undefined
  const meters: Meter[] = [
    {
      key: "context",
      label: "Context",
      percent: share,
      mark: level && size ? (level.at / size) * 100 : undefined,
      tone:
        share === undefined || share < 80
          ? "primary"
          : share < 90
            ? "warning"
            : "destructive",
    },
    ...shownWindows(answer?.windows ?? [], choice?.model ?? "").map(
      (window): Meter => {
        const percent = usedNow(window, now)
        const pace = passed(window, now)
        const ahead =
          pace === undefined ? percent >= 80 : percent > pace && percent >= 10
        return {
          key: window.label,
          label: window.model ? "Week" : window.label,
          percent,
          mark: pace,
          tone: ahead ? "warning" : "primary",
        }
      }
    ),
  ]
  const known = !loading && size !== undefined
  const cost = spent?.cost.total ?? 0
  const prompt = last ? last.input + last.cacheRead + last.cacheWrite : 0
  const spoken = [
    share === undefined
      ? "Context size not known yet"
      : `Context ${round(share)} used`,
    ...(answer?.windows ?? []).map(
      (each) => `${each.label} ${round(usedNow(each, now))} used`
    ),
  ].join(", ")
  return (
    <Popover.Root popup={popup}>
      <Popover.Trigger
        aria-label={known ? spoken : "Context"}
        aria-busy={!known || undefined}
        className={styles.figures}
        data-smith-figures={meters.length}
      >
        <Rings meters={meters} />
        <span className={styles.bars}>
          {meters.map((meter) => (
            <span key={meter.key} className={styles.item}>
              <span>{meter.label}</span>
              <Track {...meter} context={meter.key === "context"} />
              <span className={styles.value}>
                {meter.percent === undefined ? "–" : round(meter.percent)}
              </span>
            </span>
          ))}
        </span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="start" side="top" sideOffset={6}>
          <Popover.Popup data-smith-figures-detail="">
            <section
              data-smith-ui=""
              className={cn(
                styles.detail,
                "flex flex-col gap-2.5 font-sans text-sm"
              )}
            >
              <Popover.Title className="sr-only">
                Context and usage
              </Popover.Title>
              <div className="flex flex-col gap-1">
                <Line
                  label="Context"
                  detail={
                    size
                      ? `${context === undefined ? "?" : formatTokens(context)} of ${formatTokens(size)}`
                      : undefined
                  }
                >
                  {share === undefined ? "–" : round(share)}
                </Line>
                <Track {...meters[0]!} />
                <button
                  type="button"
                  className={styles.link}
                  data-smith-compaction-link=""
                  onClick={() => {
                    popup.onOpenChange(false)
                    openPlaceSettings({
                      workspace: session,
                      view: { category: "defaults" },
                    })
                  }}
                >
                  {level
                    ? `Compacts at ${formatTokens(level.at)}`
                    : level === null
                      ? "Doesn't compact by itself"
                      : "Compaction"}
                  <ChevronRightIcon aria-hidden="true" className="size-3.5" />
                </button>
              </div>
              {answer && <Windows windows={answer.windows} now={now} />}
              <hr className="m-0 h-px w-full border-0 bg-border" />
              <Line
                label="Cost"
                detail={
                  last && last.cost.total > 0
                    ? `last answer ${money(last.cost.total)}`
                    : undefined
                }
              >
                {money(cost)}
              </Line>
              {last && prompt > 0 && (
                <Line label="From cache" detail="last answer">
                  {round((last.cacheRead / prompt) * 100)}
                </Line>
              )}
              {answer?.page && <PageLink href={answer.page} />}
            </section>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

function Line({
  label,
  detail,
  children,
}: {
  label: string
  detail: string | undefined
  children: ReactNode
}) {
  return (
    <span className="flex items-baseline gap-2">
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="text-xs text-muted-foreground tabular-nums">
        {detail}
      </span>
      <span className="font-medium tabular-nums">{children}</span>
    </span>
  )
}

function Track({
  percent = 0,
  mark,
  tone,
  context = false,
}: Meter & { context?: boolean }) {
  return (
    <span aria-hidden="true" className={styles.track}>
      <span
        className={styles.used}
        style={{ inlineSize: `${percent}%`, background: colors[tone] }}
      />
      {mark !== undefined && (
        <span
          className={styles.pace}
          data-smith-context-mark={context ? "" : undefined}
          style={{ insetInlineStart: `${mark}%` }}
        />
      )}
    </span>
  )
}

const sizes: Record<number, readonly [radius: number, width: number][]> = {
  1: [[11, 2.8]],
  2: [
    [12, 2.3],
    [8.6, 2.3],
  ],
  3: [
    [12.6, 2],
    [9.6, 2],
    [6.6, 2],
  ],
}
/** The same meters as rings, the context outside, where bars don't fit. */
function Rings({ meters }: { meters: readonly Meter[] }) {
  const shown = meters.slice(0, 3)
  const geometry = sizes[shown.length]!
  return (
    <svg
      aria-hidden="true"
      className={styles.rings}
      viewBox="0 0 32 32"
      fill="none"
    >
      {shown.map(({ key, percent, mark, tone }, index) => {
        const [radius, width] = geometry[index]!
        // Round ends reach half the width further, so the arc is shorter.
        const cap = (width / (2 * Math.PI * radius)) * 100
        const angle = ((mark ?? 0) / 100) * 2 * Math.PI
        return (
          <g key={key}>
            <circle
              cx={16}
              cy={16}
              r={radius}
              stroke="color-mix(in oklab, var(--smith-foreground) 14%, transparent)"
              strokeWidth={width}
            />
            {percent !== undefined && percent > 0 && (
              <circle
                cx={16}
                cy={16}
                r={radius}
                pathLength={100}
                stroke={colors[tone]}
                strokeWidth={width}
                strokeLinecap="round"
                strokeDasharray={`${Math.max(0.01, percent - cap)} 100`}
                strokeDashoffset={-Math.min(percent, cap) / 2}
                transform="rotate(-90 16 16)"
              />
            )}
            {index === 0 && mark !== undefined && (
              <circle
                cx={16 + radius * Math.sin(angle)}
                cy={16 - radius * Math.cos(angle)}
                r={1.2}
                fill="var(--smith-foreground)"
              />
            )}
          </g>
        )
      })}
    </svg>
  )
}
export const usageComponents = [componentOf(Token, Figures)]
