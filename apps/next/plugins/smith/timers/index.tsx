import {
  type FacetSelf,
  type Reference,
  withAbortSignal,
} from "@earendil-works/pi-roam/v1"
import {
  command,
  HistoryIcon,
  plugin,
  useAction,
  useCommand,
  useHeld,
} from "@earendil-works/pi-roam/v1/web"
import {
  sidePart,
  type SideCommandsProps,
  type SidePartProps,
} from "@earendil-works/pi-roam/v1/web/transcript"
import { useEffect, useEffectEvent, useState } from "react"
import { smith } from "../plugin.ts"
import { TimerPane, type TimerRow } from "./contract.ts"
import { PaneHeader, PaneNotice, PaneError } from "../agent/pane-parts.tsx"
import { Button } from "../ui/button.tsx"
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
} from "../ui/tooltip.tsx"
import { cn } from "../ui/utils.ts"
import { AlarmClockIcon, XIcon } from "../ui/icons.ts"

const labels = smith.messages(
  { en: { title: "Timers", open: "Open scheduled reminders" } },
  "timers"
)
const token = plugin(smith.name).sidePart<undefined>("timers")
const show = {
  id: smith.id("open-timers"),
  title: labels.message("open"),
  icon: HistoryIcon,
}
function Commands({ open }: SideCommandsProps<undefined>) {
  useCommand(show, () => open())
  return null
}
export function registerTimers(self: FacetSelf) {
  command(self, show)
  return {
    translations: labels.translations,
    part: sidePart({
      token,
      title: labels.message("title"),
      icon: HistoryIcon,
      commands: Commands,
      component: Pane,
      keepMounted: false,
    }),
  }
}
function Pane({ session, conversation }: SidePartProps<undefined>) {
  const hold = useHeld(TimerPane, { session, conversation }, [])
  if (hold.kind === "failed") return <PaneError text={hold.error} />
  if (hold.kind !== "ready")
    return (
      <PaneNotice loading={hold.kind === "loading"}>
        {hold.kind === "loading"
          ? "Loading timers…"
          : "This conversation’s timers are unavailable."}
      </PaneNotice>
    )
  return (
    <List api={hold.held.plain} key={JSON.stringify([session, conversation])} />
  )
}
function List({
  api,
}: {
  api: Pick<Reference<typeof TimerPane>, "list" | "cancel">
}) {
  const read = useAction(),
    write = useAction()
  const [view, setView] = useState<{ rows: TimerRow[]; canCancel: boolean }>()
  const [error, setError] = useState(false),
    [uncertain, setUncertain] = useState(false)
  const [revision, refresh] = useState(0)
  const poll = useEffectEvent((signal: AbortSignal) =>
    read.overlap((ctx) => api.list({}, withAbortSignal(signal, ctx)))
  )
  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    async function load() {
      const result = await poll(controller.signal)
      if (controller.signal.aborted) return
      const data = result.kind === "done" ? result.value : undefined
      setView(data)
      setError(!data)
      timer = setTimeout(
        () => void load(),
        data?.rows.some((t) => t.status === "pending") ? 1800 : 5000
      )
    }
    void load()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [revision])
  async function cancel(row: TimerRow) {
    if (
      write.pending ||
      !view?.canCancel ||
      row.status !== "pending" ||
      !window.confirm(
        `Cancel timer #${row.id} and all remaining reminders? Messages already delivered will remain.`
      )
    )
      return
    const result = await write.run((ctx) =>
      api.cancel({ id: row.id, createdAt: row.createdAt, confirmed: true }, ctx)
    )
    setUncertain(result.kind !== "done")
    refresh((n) => n + 1)
  }
  if (!view)
    return (
      <PaneNotice loading={!error}>
        {error ? "Could not read timers. Check access." : "Loading timers…"}
      </PaneNotice>
    )
  const rows = [...view.rows].sort(
    (a, b) =>
      (a.nextAt ?? Infinity) - (b.nextAt ?? Infinity) ||
      b.createdAt - a.createdAt
  )
  return (
    <TooltipProvider>
      <section
        data-smith-ui=""
        className="box-border h-full min-h-0 min-w-0 flex-1 overflow-y-auto font-sans text-sm [overflow-wrap:anywhere] text-foreground"
        aria-label="Scheduled reminders"
      >
        <PaneHeader>
          <strong className="font-medium text-foreground">Timers</strong>
          <span aria-live="polite">
            {rows.filter((t) => t.status === "pending").length} pending
          </span>
        </PaneHeader>
        {uncertain && (
          <p role="alert" className="m-0 px-3.5 py-3 text-sm text-destructive">
            Cancellation not confirmed. Check the timer’s status before
            retrying.
          </p>
        )}
        {!rows.length && (
          <PaneNotice>
            No reminders. Ask your agent to schedule one in this conversation.
          </PaneNotice>
        )}
        <div className="flex flex-col gap-0.5 p-2">
          {rows.map((row) => (
            <article
              key={row.id}
              className="flex min-w-0 items-start gap-2 rounded-md px-1.5 py-2 focus-within:bg-muted/50 hover:bg-muted/50"
            >
              <AlarmClockIcon
                aria-hidden="true"
                className={cn(
                  "mt-0.5 size-4 shrink-0",
                  row.status === "pending"
                    ? "text-primary"
                    : "text-muted-foreground"
                )}
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                  <strong
                    className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]"
                    dir="auto"
                  >
                    {row.label || `Timer #${row.id}`}
                  </strong>
                  <span
                    className="shrink-0 text-xs leading-5 text-muted-foreground"
                    data-state={row.status}
                  >
                    {row.status}
                  </span>
                </div>
                <p
                  dir="auto"
                  className="m-0 mt-1 [overflow-wrap:anywhere] whitespace-pre-wrap select-text"
                >
                  {row.message}
                </p>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                  <small className="min-w-0 text-xs leading-5 text-muted-foreground tabular-nums">
                    {row.nextAt !== undefined
                      ? `Next: ${new Date(row.nextAt).toLocaleString()}`
                      : `Created: ${new Date(row.createdAt).toLocaleString()}`}
                    {row.everyMs
                      ? ` · every ${row.everyMs / 1000}s · ${row.runs}/${row.maxRuns}`
                      : ""}
                  </small>
                  {view.canCancel && row.status === "pending" && (
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            className="h-auto min-h-7 max-w-full whitespace-normal hover:text-destructive pointer-coarse:min-h-11"
                            disabled={write.pending}
                            onClick={(e) => {
                              if (e.isTrusted) void cancel(row)
                            }}
                          />
                        }
                      >
                        <XIcon aria-hidden="true" className="size-3.5" />
                        Cancel timer
                      </TooltipTrigger>
                      <TooltipContent>
                        Cancel remaining reminders
                      </TooltipContent>
                    </Tooltip>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>
    </TooltipProvider>
  )
}
