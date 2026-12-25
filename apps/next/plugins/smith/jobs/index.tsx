import {
  type FacetSelf,
  type Reference,
  withAbortSignal,
} from "@earendil-works/pi-roam/v1"
import {
  BuildIcon,
  command,
  plugin,
  useAction,
  useCommand,
  useHeld,
} from "@earendil-works/pi-roam/v1/web"
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions"
import {
  sidePart,
  useSessionSide,
  type SideCommandsProps,
  type SidePartProps,
} from "@earendil-works/pi-roam/v1/web/transcript"
import { TerminalsPane } from "@earendil-works/pi-roam/v1/web/terminals"
import { useEffect, useEffectEvent, useState } from "react"
import { smith } from "../plugin.ts"
import { JobPane, type JobRow, type JobView, type Scope } from "./contract.ts"
import { PaneHeader, PaneNotice, PaneError } from "../agent/pane-parts.tsx"
import { Button } from "../ui/button.tsx"
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
} from "../ui/tooltip.tsx"
import { cn } from "../ui/utils.ts"
import {
  SquareIcon,
  SquareTerminalIcon,
  ChevronRightIcon,
} from "../ui/icons.ts"

const labels = smith.messages(
  { en: { title: "Jobs", open: "Open background jobs" } },
  "jobs"
)
const token = plugin(smith.name).sidePart<undefined>("jobs")
const openJobs = {
  id: smith.id("open-jobs"),
  title: labels.message("open"),
  icon: BuildIcon,
}
function Commands({ open }: SideCommandsProps<undefined>) {
  useCommand(openJobs, () => open())
  return null
}
export function registerJobs(self: FacetSelf) {
  command(self, openJobs)
  return {
    translations: labels.translations,
    part: sidePart({
      token,
      title: labels.message("title"),
      icon: BuildIcon,
      commands: Commands,
      component: Pane,
    }),
  }
}
function Pane({ session, conversation }: SidePartProps<undefined>) {
  const where = useConversationLocation(session, conversation)
  if (where.kind !== "ready" || !where.chosen)
    return (
      <PaneNotice loading={where.kind === "loading"}>
        {where.kind === "loading"
          ? "Loading jobs…"
          : "No machine selected for this conversation."}
      </PaneNotice>
    )
  const scope = { session, conversation, machine: where.chosen.machine }
  return <Scoped key={JSON.stringify(scope)} scope={scope} />
}
function Scoped({ scope }: { scope: Scope }) {
  const hold = useHeld(JobPane, scope, [])
  if (hold.kind === "failed") return <PaneError text={hold.error} />
  if (hold.kind !== "ready")
    return (
      <PaneNotice loading={hold.kind === "loading"}>
        {hold.kind === "loading" ? "Loading jobs…" : "Jobs are unavailable."}
      </PaneNotice>
    )
  return <List api={hold.held.plain} conversation={scope.conversation} />
}
const active = (job: JobRow) =>
  job.status === "running" || job.status === "queued"
type Api = Pick<Reference<typeof JobPane>, "list" | "stop">
function List({ api, conversation }: { api: Api; conversation: string }) {
  const side = useSessionSide()
  const read = useAction(),
    stop = useAction()
  const [view, setView] = useState<JobView>()
  const [error, setError] = useState<string>()
  const [refresh, setRefresh] = useState(0)
  // One read at a time, only while mounted. A change of session, conversation
  // or machine unmounts the list, aborting outstanding reads and confirmation.
  const poll = useEffectEvent((signal: AbortSignal) =>
    read.overlap((ctx) => api.list({}, withAbortSignal(signal, ctx)))
  )
  useEffect(() => {
    const request = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = async () => {
      const result = await poll(request.signal)
      if (request.signal.aborted) return
      const data = result.kind === "done" ? result.value : undefined
      setView(data)
      setError(result.kind === "failed" ? result.error : undefined)
      timer = setTimeout(
        () => void load(),
        data?.rows.some(active) ? 1200 : 4000
      )
    }
    void load()
    return () => {
      request.abort()
      clearTimeout(timer)
    }
  }, [refresh])
  if (error) return <PaneError text={error} />
  if (!view) return <PaneNotice loading>Loading jobs…</PaneNotice>
  const running = view.rows.filter(active)
  return (
    <TooltipProvider>
      <section
        data-smith-ui=""
        className="box-border h-full min-h-0 min-w-0 flex-1 overflow-y-auto font-sans text-sm [overflow-wrap:anywhere] text-foreground"
        aria-label="Background jobs"
      >
        <PaneHeader>
          <span>Conversation {conversation}</span>
          <strong className="font-medium text-foreground" aria-live="polite">
            {running.length} active · {view.rows.length} total
          </strong>
        </PaneHeader>
        <PaneError text={stop.error} />
        {!view.rows.length && (
          <PaneNotice>
            Background builds and tests for this conversation will appear here.
          </PaneNotice>
        )}
        <div className="flex flex-col gap-0.5 p-2">
          {[...running, ...view.rows.filter((job) => !active(job))].map(
            (job) => {
              const state = job.exitCode ? "failed" : job.status
              const failed =
                state === "failed" || state === "lost" || state === "timeout"
              return (
                <article
                  key={job.id}
                  className="flex min-w-0 items-start gap-2 rounded-md px-1.5 py-2 focus-within:bg-muted/50 hover:bg-muted/50"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "mx-1 mt-1.5 size-2 shrink-0 rounded-full",
                      failed
                        ? "bg-destructive"
                        : state === "running"
                          ? "bg-success"
                          : state === "queued"
                            ? "bg-warning"
                            : "bg-muted-foreground/40"
                    )}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                      <strong className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">
                        #{job.id} · {job.name}
                      </strong>
                      <span
                        data-state={state}
                        className={cn(
                          "shrink-0 text-xs leading-5 tabular-nums",
                          failed ? "text-destructive" : "text-muted-foreground"
                        )}
                      >
                        {job.status}
                        {job.exitCode !== undefined
                          ? ` · exit ${job.exitCode}`
                          : ""}
                      </span>
                    </div>
                    <small className="block text-xs leading-5 text-muted-foreground tabular-nums">
                      {new Date(job.startedAt).toLocaleString()}
                      {job.endedAt !== undefined
                        ? ` · ${Math.max(0, Math.round((job.endedAt - job.startedAt) / 1000))}s`
                        : ""}
                    </small>
                    <div className="mt-1 flex flex-wrap items-center gap-1 empty:hidden">
                      {side &&
                        job.terminal &&
                        job.status !== "stopped" &&
                        job.status !== "timeout" && (
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="xs"
                                  className="h-auto min-h-7 max-w-full [overflow-wrap:anywhere] whitespace-normal pointer-coarse:min-h-11"
                                  onClick={() =>
                                    side.open(TerminalsPane, job.terminal)
                                  }
                                />
                              }
                            >
                              <SquareTerminalIcon
                                aria-hidden="true"
                                className="size-3.5"
                              />
                              Terminal · {job.terminal.slice(-8)}
                            </TooltipTrigger>
                            <TooltipContent>
                              Show in the terminal panel
                            </TooltipContent>
                          </Tooltip>
                        )}
                      {active(job) && view.canStop && (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                className="h-auto min-h-7 max-w-full whitespace-normal hover:text-destructive pointer-coarse:min-h-11"
                                disabled={stop.pending}
                                onClick={async (event) => {
                                  if (
                                    !event.isTrusted ||
                                    !window.confirm(
                                      `Stop job #${job.id} (${job.name}) in conversation ${conversation}? This will interrupt the running command.`
                                    )
                                  )
                                    return
                                  await stop.run((ctx) =>
                                    api.stop(
                                      {
                                        id: job.id,
                                        startedAt: job.startedAt,
                                        confirmed: true,
                                      },
                                      ctx
                                    )
                                  )
                                  setRefresh((n) => n + 1)
                                }}
                              />
                            }
                          >
                            <SquareIcon aria-hidden="true" />
                            Stop
                          </TooltipTrigger>
                          <TooltipContent>Stop the job</TooltipContent>
                        </Tooltip>
                      )}
                    </div>
                    {job.status === "lost" && (
                      <p className="m-0 pt-1 text-xs text-destructive">
                        Outcome unknown. Check Terminals and the command’s
                        effects before retrying.
                      </p>
                    )}
                    {job.tail && (
                      <details className="group/output mt-1">
                        <summary className="box-border flex min-h-7 cursor-pointer list-none items-center gap-1 rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
                          <ChevronRightIcon
                            aria-hidden="true"
                            className="size-3.5 transition-transform group-open/output:rotate-90 motion-reduce:transition-none"
                          />
                          Recent output
                        </summary>
                        <pre
                          dir="auto"
                          className="m-0 mt-1 min-w-0 rounded-md bg-muted p-2 font-mono text-xs leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap select-text [tab-size:4]"
                        >
                          {job.tail}
                        </pre>
                      </details>
                    )}
                  </div>
                </article>
              )
            }
          )}
        </div>
      </section>
    </TooltipProvider>
  )
}
