import * as React from "react"
import {
  CheckIcon,
  ClockIcon,
  CornerDownLeftIcon,
  ExternalLinkIcon,
  FileTextIcon,
  KeyRoundIcon,
  SquareIcon,
  SquareTerminalIcon,
} from "lucide-react"
import { toast } from "@/lib/smith/toast"

import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Input } from "@/components/ui/input"
import { TitleTooltip } from "@/components/ui/tooltip"
import {
  FADE_UNDER_ACTIONS,
  REVEAL_ON_HOVER,
} from "@/features/smith/agent/shared"
import {
  devServerTabUrl,
  directPreviewUrl,
  navigateTab,
  showPreview,
} from "@/features/smith/agent/browser-preview"
import { checkForwardHelper } from "@/features/smith/agent/forward-helper"
import {
  clientIsMachine,
  fetchPreviewClient,
} from "@/features/smith/agent/preview-client"
import {
  openJobTerminal,
  takePendingRevealJob,
  useSmithEvent,
} from "@/features/smith/agent/events"
import { useRunningTerminalWaits } from "@/features/smith/agent/running-waits"
import type { RunningTerminalWait } from "@/features/smith/agent/terminal-call"
import {
  jobPrompt,
  useAgentJobs,
  type AgentJob,
} from "@/features/smith/agent/job-state"
import {
  postAgentJson,
  useAgentExtensions,
  type AgentExtensionState,
} from "@/features/smith/agent/agent-extensions"
import {
  useTrackWaitingCard,
  waitingCardKey,
} from "@/features/smith/agent/waiting-cards"
import {
  errorText,
  FinishedGroup,
  IconAction,
  relativeTime,
  TextDialog,
  useNow,
} from "@/features/smith/agent/shared"
import {
  registerToolRenderer,
  toolArgs,
  toolDetails,
  useToolRenderContext,
  type ToolRendererProps,
} from "@/features/smith/tool-renderers/registry"
import {
  formatBytes,
  useMachineResources,
} from "@/features/smith/resources-dialog"
import { useMachineFeature } from "@/features/smith/machine-store"
import { normalizeCwd } from "@/features/smith/right-sidebar-shared"
import { cn } from "@/lib/utils"
import { useMachineId } from "@/lib/smith/machine-context"
import type { TabIndicator } from "@/features/smith/pane-tab"
import type { RightSidebarPluginProps, SmithWebPlugin } from "./contract"

type Job = AgentJob

function statusClass(job: Job) {
  const prompt = jobPrompt(job)
  if (prompt && !prompt.quiet) return "animate-pulse bg-sky-500"
  // The same colors as the job dots in the sidebar and the terminal tabs:
  // green runs, gray ended, red failed. Only a wait for input pulses.
  if (job.status === "running") return "bg-success"
  if (job.status === "exited" && job.exitCode === 0)
    return "bg-muted-foreground/50"
  if (job.status === "stopped") return "bg-muted-foreground"
  return "bg-destructive"
}

/** The agent's turn ended on this job; it goes on when the job ends. */
function agentWaitsOn(job: Job) {
  return job.status === "running" && Boolean(job.waitOnExit) && !jobPrompt(job)
}

function statusText(job: Job, now: number) {
  switch (job.status) {
    case "running": {
      const prompt = jobPrompt(job)
      if (prompt) return prompt.text
      return agentWaitsOn(job)
        ? `Agent waits for it, started ${relativeTime(job.startedAt, now)}`
        : `Running, started ${relativeTime(job.startedAt, now)}`
    }
    case "exited":
      return `${job.exitCode === 0 ? "Finished" : `Failed with code ${job.exitCode}`} ${relativeTime(job.endedAt, now)}`
    case "stopped":
      return `Stopped ${relativeTime(job.endedAt, now)}`
    case "lost":
      return `Lost in a server restart ${relativeTime(job.endedAt, now)}`
    default:
      return `Could not start ${relativeTime(job.endedAt, now)}`
  }
}

/**
 * Open a dev server in a new browser tab (`tabRoute` in
 * preview-client.ts): from localhost when this browser runs on its
 * machine, from localhost on this computer when it is another machine of
 * the hub, from `smith forward` on this computer when it forwards the
 * port, else through the hub.
 */
async function openInNewTab(
  machineId: string,
  address: { port: number; path: string }
) {
  const direct = directPreviewUrl(machineId, address)
  if (direct) {
    window.open(direct, "_blank", "noopener,noreferrer")
    return
  }
  // Open the tab in the click, so the browser does not block it.
  const tab = window.open("", "_blank")
  try {
    navigateTab(tab, await devServerTabUrl(machineId, address))
  } catch (error) {
    tab?.close()
    toast.error(errorText(error))
  }
}

function JobsSection({
  agentId,
  cwd,
  state,
  viewerContextId,
}: {
  agentId: string
  cwd?: string
  state: Record<string, unknown>
  viewerContextId: string
}) {
  const machineId = useMachineId()
  // The Preview is part of the Browser tab.
  const previewAvailable = useMachineFeature("browser")
  // Ask early which computer this browser runs on, and, when it is not a
  // machine of the hub, whether `smith forward` runs there, so that a job
  // link opens localhost in the click.
  React.useEffect(() => {
    void fetchPreviewClient().then((client) => {
      if (!clientIsMachine(client)) void checkForwardHelper()
    })
  }, [machineId])
  const jobs = (state.jobs as Array<Job> | undefined) ?? []
  const now = useNow()
  // The memory of each running job, with every process it started.
  const resources = useMachineResources(
    viewerContextId,
    jobs.some((job) => job.status === "running")
  )
  const memoryOf = (jobId: string) =>
    resources.data?.jobs.find((item) => item.id === jobId)?.memory
  const [logJob, setLogJob] = React.useState<Job | null>(null)
  // The jobs that the agent's running terminal waits wait on.
  const waits = useRunningTerminalWaits()
  const waitOn = (jobId: string) => waits.find((wait) => wait.jobId === jobId)
  // A tap on a job in the conversation: scroll to its row and mark it.
  const listRef = React.useRef<HTMLDivElement>(null)
  const [revealed, setRevealed] = React.useState<string | null>(null)
  const [finishedOpen, setFinishedOpen] = React.useState(false)
  const jobIdsKey = jobs.map((job) => job.id).join(" ")
  const takeReveal = React.useEffectEvent(() => {
    const jobId = takePendingRevealJob(jobs.map((job) => job.id))
    if (!jobId) return
    if (jobs.find((job) => job.id === jobId)?.status !== "running")
      setFinishedOpen(true)
    setRevealed(jobId)
  })
  useSmithEvent("smith:reveal-job", () => takeReveal())
  React.useEffect(() => takeReveal(), [jobIdsKey])
  React.useEffect(() => {
    if (!revealed) return
    const frame = requestAnimationFrame(() => {
      listRef.current
        ?.querySelector(`[data-job-id="${CSS.escape(revealed)}"]`)
        ?.scrollIntoView({ block: "nearest", behavior: "smooth" })
    })
    const timer = window.setTimeout(() => setRevealed(null), 2000)
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [revealed])
  const stop = (jobId: string) => {
    void postAgentJson(
      machineId,
      viewerContextId,
      agentId,
      "/api/agent/job/stop",
      {
        jobId,
      }
    ).catch((error: unknown) => toast.error(errorText(error)))
  }
  const row = (job: Job) => {
    const running = job.status === "running"
    const address = running && previewAvailable ? job.devServer : undefined
    const openPreview = () => {
      if (!address) return
      showPreview({
        machineId,
        agentId,
        cwd: cwd || normalizeCwd(job.cwd ?? ""),
        port: address.port,
        path: address.path,
        label: job.name,
        open: true,
      })
    }
    // Each action is 1.75rem wide, with a 0.125rem gap between.
    const actions = (running ? 3 : 1) + (address ? 1 : 0)
    const wait = running ? waitOn(job.id) : undefined
    return (
      <Item
        key={job.id}
        size="sm"
        data-job-id={job.id}
        className={cn(
          "group/row relative gap-2 px-1.5 py-1.5 hover:bg-muted/50",
          address && "cursor-pointer",
          wait && "bg-sky-500/10 ring-1 ring-sky-500/30 ring-inset",
          revealed === job.id && "bg-muted ring-1 ring-ring/40 ring-inset"
        )}
        {...(address
          ? {
              role: "button",
              tabIndex: 0,
              "aria-label": `Open preview of ${job.name}`,
              onClick: (event: React.MouseEvent) => {
                // The buttons of the row do their own work.
                if ((event.target as Element).closest("button, a")) return
                openPreview()
              },
              onKeyDown: (event: React.KeyboardEvent) => {
                if (event.target !== event.currentTarget) return
                if (event.key !== "Enter" && event.key !== " ") return
                event.preventDefault()
                openPreview()
              },
            }
          : {})}
      >
        <ItemMedia>
          {wait ? (
            <Spinner
              size="sm"
              className="text-sky-600 dark:text-sky-400"
              aria-label="The agent waits on this job now"
            />
          ) : agentWaitsOn(job) ? (
            // The same clock as the agent's row in the sidebar.
            <ClockIcon
              className="size-3.5 text-success"
              aria-label="The agent waits for this job"
            />
          ) : (
            <span
              className={cn("size-2 rounded-full", statusClass(job))}
              aria-hidden="true"
            />
          )}
        </ItemMedia>
        <ItemContent
          className={cn("min-w-0", FADE_UNDER_ACTIONS)}
          style={
            {
              "--actions-width": `${actions * 1.75 + (actions - 1) * 0.125}rem`,
            } as React.CSSProperties
          }
        >
          <TitleTooltip title={job.command}>
            <ItemTitle className="block max-w-full truncate">
              {job.name}
            </ItemTitle>
          </TitleTooltip>
          <ItemDescription>
            {wait ? <AgentWaitingBadge wait={wait} /> : null}
            {statusText(job, now)}
            {running && memoryOf(job.id) !== undefined
              ? ` · ${formatBytes(memoryOf(job.id))}`
              : ""}
          </ItemDescription>
        </ItemContent>
        <ItemActions
          className={cn(
            "absolute top-1/2 right-1.5 -translate-y-1/2 gap-0.5 group-focus-within/row:opacity-100",
            REVEAL_ON_HOVER
          )}
        >
          {address ? (
            <IconAction
              label="Open in new tab"
              icon={<ExternalLinkIcon />}
              onClick={() => void openInNewTab(machineId, address)}
            />
          ) : null}
          {running ? (
            <IconAction
              label="Show in the Terminal tab"
              icon={<SquareTerminalIcon />}
              onClick={() => openJobTerminal(job.id)}
            />
          ) : null}
          <IconAction
            label="Show the output"
            icon={<FileTextIcon />}
            onClick={() => setLogJob(job)}
          />
          {running ? (
            <IconAction
              label="Stop the job"
              icon={<SquareIcon />}
              tone="destructive"
              onClick={() => stop(job.id)}
            />
          ) : null}
        </ItemActions>
      </Item>
    )
  }
  const active = jobs.filter((job) => job.status === "running")
  const finished = jobs.filter((job) => job.status !== "running")
  // Waits on the jobs of other agents: they have no row of their own here.
  const otherWaits = waits.filter(
    (wait) => !active.some((job) => job.id === wait.jobId)
  )
  return (
    <>
      <div ref={listRef} className="space-y-1.5">
        {otherWaits.length ? (
          <ItemGroup className="gap-0.5">
            {otherWaits.map((wait) => (
              <OtherJobWaitRow key={wait.callId} wait={wait} />
            ))}
          </ItemGroup>
        ) : null}
        {active.length ? (
          <ItemGroup className="gap-0.5">{active.map(row)}</ItemGroup>
        ) : otherWaits.length ? null : (
          <p className="px-1 text-xs text-muted-foreground">No job runs now.</p>
        )}
        <FinishedGroup
          count={finished.length}
          open={finishedOpen}
          onOpenChange={setFinishedOpen}
        >
          <ItemGroup className="gap-0.5">{finished.map(row)}</ItemGroup>
        </FinishedGroup>
      </div>
      {logJob ? (
        <TextDialog
          open
          onOpenChange={(open) => {
            if (!open) setLogJob(null)
          }}
          title={`Output of ${logJob.name}`}
          path="/api/agent/job/log"
          searchParams={{ jobId: logJob.id, tail: 2000 }}
          refreshMs={logJob.status === "running" ? 2000 : undefined}
          agentId={agentId}
          viewerContextId={viewerContextId}
        />
      ) : null}
    </>
  )
}

/** The mark of a job that the agent's running terminal wait waits on. */
function AgentWaitingBadge({ wait }: { wait: RunningTerminalWait }) {
  return (
    <TitleTooltip
      title={
        wait.pattern
          ? `Until ${wait.pattern}`
          : "Until the job exits or waits for input"
      }
    >
      <Badge
        variant="secondary"
        className="mr-1.5 h-4 bg-sky-500/15 px-1.5 align-[1px] text-[10px] text-sky-700 dark:text-sky-300"
      >
        Agent waiting
      </Badge>
    </TitleTooltip>
  )
}

/** A wait on the job of another agent, which has no row in this list. */
function OtherJobWaitRow({ wait }: { wait: RunningTerminalWait }) {
  return (
    <Item
      size="sm"
      data-job-id={wait.jobId}
      className="relative gap-2 bg-sky-500/10 px-1.5 py-1.5 ring-1 ring-sky-500/30 ring-inset"
    >
      <ItemMedia>
        <Spinner
          size="sm"
          className="text-sky-600 dark:text-sky-400"
          aria-label="The agent waits on this job now"
        />
      </ItemMedia>
      <ItemContent className="min-w-0">
        <TitleTooltip title={wait.jobId}>
          <ItemTitle className="block max-w-full truncate">
            {wait.name ?? wait.jobId}
          </ItemTitle>
        </TitleTooltip>
        <ItemDescription>
          <AgentWaitingBadge wait={wait} />
          {wait.agentId ? `A job of agent ${wait.agentId}` : "Another job"}
        </ItemDescription>
      </ItemContent>
    </Item>
  )
}

function jobsOf(state: AgentExtensionState) {
  return (state.jobs as Array<Job> | undefined) ?? []
}

function jobsSummary(state: AgentExtensionState) {
  const jobs = jobsOf(state)
  const waiting = jobs.filter((job) => {
    const prompt = jobPrompt(job)
    return prompt && !prompt.quiet
  }).length
  if (waiting) return `${waiting} waiting for input`
  const running = jobs.filter((job) => job.status === "running").length
  return running ? `${running} running` : undefined
}

function runningJobs(state: AgentExtensionState): TabIndicator | undefined {
  const count = jobsOf(state).filter((job) => job.status === "running").length
  if (count === 0) return undefined
  const label = count === 1 ? "1 job runs" : `${count} jobs run`
  return { label, count, dot: "green" }
}

function JobsPanel({
  active,
  agentId,
  cwd,
  viewerContextId,
}: RightSidebarPluginProps) {
  const query = useAgentExtensions(
    viewerContextId,
    agentId,
    active && Boolean(agentId)
  )
  if (!agentId) return null
  const state = query.data ?? {}
  const jobs = jobsOf(state)
  const summary = jobsSummary(state)
  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <header className="flex shrink-0 items-center gap-2 border-b border-border/60 px-3 py-2">
        <SquareTerminalIcon
          aria-hidden="true"
          className="size-4 text-muted-foreground"
        />
        <h2 className="text-sm font-medium">Background jobs</h2>
        {summary ? (
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {summary}
          </span>
        ) : null}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {jobs.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">
            No background jobs yet. Ask the agent to run a command in the
            background.
          </p>
        ) : (
          <JobsSection
            agentId={agentId}
            cwd={cwd}
            state={state}
            viewerContextId={viewerContextId}
          />
        )}
      </div>
    </div>
  )
}

const InlineJobTerminal = React.lazy(
  () => import("@/features/smith/agent/inline-job-terminal")
)

type TerminalInput = (data: string) => boolean

/**
 * A password field for a job that asks for a secret (echo off). What the
 * user types goes to the job's terminal, with Enter. It does not go to the
 * conversation or to the agent.
 */
function JobSecretInput({
  prompt,
  inputRef,
  showTerminal,
  onShowTerminalChange,
}: {
  prompt: string
  inputRef: React.RefObject<TerminalInput | null>
  showTerminal: boolean
  onShowTerminalChange: (show: boolean) => void
}) {
  const [value, setValue] = React.useState("")
  // The terminal does not echo a secret: show that the input went to it.
  const [sent, setSent] = React.useState(false)
  React.useEffect(() => {
    if (!sent) return
    const timer = window.setTimeout(() => setSent(false), 4000)
    return () => window.clearTimeout(timer)
  }, [sent])
  const submit = () => {
    if (!inputRef.current?.(`${value}\r`)) {
      toast.error("The terminal is not connected. Try again in a moment.")
      return
    }
    setValue("")
    setSent(true)
  }
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <KeyRoundIcon
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="password"
            // Not a site login: do not offer to save it.
            autoComplete="off"
            data-1p-ignore
            data-lpignore="true"
            autoFocus
            aria-label={prompt || "Password"}
            placeholder={prompt || "Password"}
            className="pl-8"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return
              event.preventDefault()
              submit()
            }}
          />
        </div>
        <Button type="button" variant="outline" onClick={submit}>
          <CornerDownLeftIcon aria-hidden="true" />
          Enter
        </Button>
      </div>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1" role="status">
          {sent ? (
            <span className="inline-flex items-center gap-1 text-foreground">
              <CheckIcon className="size-3.5" aria-hidden="true" />
              Sent to the terminal.
            </span>
          ) : (
            "Goes only to the terminal. The agent does not see it."
          )}
        </span>
        <button
          type="button"
          className="shrink-0 rounded-sm underline-offset-2 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
          onClick={() => onShowTerminalChange(!showTerminal)}
        >
          {showTerminal ? "Hide terminal" : "Show terminal"}
        </button>
      </div>
    </div>
  )
}

/** An interactive job_start call: its job's live terminal, while it runs. */
function JobStartCard({ block, fallback }: ToolRendererProps) {
  const { viewerContextId, agentId } = useToolRenderContext()
  const interactive = toolArgs(block).interactive === true && block.running
  const { jobs } = useAgentJobs(
    viewerContextId,
    interactive ? agentId : undefined
  )
  const job = interactive
    ? jobs.find((item) => item.callId === block.callId)
    : undefined
  const trackRef = useTrackWaitingCard(
    job?.status === "running"
      ? waitingCardKey(viewerContextId, agentId, `job:${job.id}`)
      : undefined,
    "terminal"
  )
  const terminalInputRef = React.useRef<TerminalInput | null>(null)
  const [showTerminal, setShowTerminal] = React.useState(false)
  if (!interactive) return <>{fallback}</>
  const running = job?.status === "running"
  const secret = running && job.waiting?.secret === true
  const args = toolArgs(block)
  const prompt = job?.focus?.prompt ?? args.prompt
  const name = job?.name ?? (typeof args.name === "string" ? args.name : "")
  return (
    <div
      ref={trackRef}
      className="space-y-2 rounded-xl border border-sky-500/30 bg-sky-500/5 p-3 text-sm"
    >
      <div className="flex min-w-0 items-center gap-2">
        <SquareTerminalIcon className="size-4 shrink-0 text-sky-600 dark:text-sky-400" />
        <span className="truncate font-medium">{name || "Terminal"}</span>
        {typeof prompt === "string" && prompt ? (
          <span className="truncate text-muted-foreground">· {prompt}</span>
        ) : null}
      </div>
      {secret ? (
        <JobSecretInput
          prompt={job.waiting?.prompt.trim() ?? ""}
          inputRef={terminalInputRef}
          showTerminal={showTerminal}
          onShowTerminalChange={setShowTerminal}
        />
      ) : null}
      {running ? (
        <React.Suspense
          fallback={
            secret && !showTerminal ? null : (
              <div className="h-56 rounded-md border bg-background" />
            )
          }
        >
          {/* The terminal stays connected while the password field shows. */}
          <InlineJobTerminal
            jobId={job.id}
            hidden={secret && !showTerminal}
            inputRef={terminalInputRef}
          />
        </React.Suspense>
      ) : (
        <div className="text-xs text-muted-foreground">Starting…</div>
      )}
    </div>
  )
}

registerToolRenderer("job_start", {
  Card: JobStartCard,
  standsOut: (block) => toolArgs(block).interactive === true && block.running,
  summary(block) {
    const args = toolArgs(block)
    const id = toolDetails<{ id: string }>(block).id
    const command = typeof args.command === "string" ? args.command : ""
    return [id, command].filter(Boolean).join(" · ")
  },
})

// The old job tools, in earlier transcripts.
for (const name of ["job_status", "job_output", "job_stop"]) {
  registerToolRenderer(name, {
    summary(block) {
      const id = toolArgs(block).id
      return typeof id === "string" ? id : "all jobs"
    },
  })
}

export const jobsWebPlugin: SmithWebPlugin = {
  id: "jobs",
  contribute(contributions) {
    contributions.rightSidebarTab({
      id: "plugin:jobs",
      title: "Jobs",
      keywords: ["background", "processes"],
      icon: <SquareTerminalIcon />,
      feature: "background-jobs",
      requiresAgent: true,
      indicator: runningJobs,
      Component: JobsPanel,
    })
  },
}
