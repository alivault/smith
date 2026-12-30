import * as React from "react"
import { ArchiveRestoreIcon, SquareIcon, XIcon } from "lucide-react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "@/lib/smith/toast"

import type {
  AgentJob,
  ArchivedAgentEntry,
  ArchivedAgentsResponse,
  RestoreAgentResponse,
} from "@/lib/smith/api"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  showCommandItem,
} from "@/components/ui/command"
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer"
import { Kbd } from "@/components/ui/kbd"
import { Spinner } from "@/components/ui/spinner"
import { TitleTooltip } from "@/components/ui/tooltip"
import { postAgentJson } from "@/features/smith/agent/agent-extensions"
import { errorText } from "@/features/smith/agent/shared"
import { formatDisplayPath } from "@/features/smith/app-shell-common"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { smithQueryKeys } from "@/features/smith/query-keys"
import { useIsMobile } from "@/hooks/use-mobile"
import { useMachineId } from "@/lib/smith/machine-context"
import { cn } from "@/lib/utils"
import { settle } from "@/lib/settle"

type ArchivedAgentsData = Extract<ArchivedAgentsResponse, { ok: true }>
type RestoreAgentData = Extract<RestoreAgentResponse, { ok: true }>

const archivedDateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
})

function formatArchivedAt(value?: string) {
  if (!value) return ""
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? "" : archivedDateFormat.format(date)
}

/** The rows that show at first, and that "Show more" adds: a machine can have
 * more than a thousand archived agents. The search finds all of them. */
const PAGE_SIZE = 50
/** The item that shows more rows. Not the ID of an agent. */
const MORE = "show-more"

/** The jobs of an archived agent that still run (or wait for input). */
function runningJobs(agent: ArchivedAgentEntry): Array<AgentJob> {
  return (agent.jobs ?? []).filter((job) => job.state !== "failed")
}

/** What the dialog shows first, for example from the sidebar. */
export type ArchivedAgentsView = { project?: string; jobs?: boolean }

type ArchivedAgentsDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  viewerContextId: string
  /** Show only the agents with running jobs, or of one project. */
  initialView?: ArchivedAgentsView
  /** Called after a restore, so the sidebar can show the project. */
  onRestored?: (result: RestoreAgentData) => void
}

export function ArchivedAgentsDialog({
  open,
  onOpenChange,
  viewerContextId,
  initialView,
  onRestored,
}: ArchivedAgentsDialogProps) {
  const machineId = useMachineId()
  const isMobile = useIsMobile()
  const queryClient = useQueryClient()
  const [filter, setFilter] = React.useState("")
  const [jobsOnly, setJobsOnly] = React.useState(false)
  const [project, setProject] = React.useState<string | undefined>()
  const [selected, setSelected] = React.useState("")
  const [limit, setLimit] = React.useState(PAGE_SIZE)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [stopping, setStopping] = React.useState<ReadonlySet<string>>(
    () => new Set()
  )

  React.useEffect(() => {
    if (!open) {
      setFilter("")
      setSelected("")
      setLimit(PAGE_SIZE)
      setStopping(new Set())
      return
    }
    setJobsOnly(Boolean(initialView?.jobs))
    setProject(initialView?.project)
  }, [open, initialView])

  const archivedQuery = useQuery({
    queryKey: smithQueryKeys.archivedAgents(viewerContextId),
    queryFn: () =>
      fetchJson<ArchivedAgentsData>(
        buildRequestUrl("/api/agents/archived", {
          machineId,
          contextId: viewerContextId,
        })
      ),
    enabled: open && Boolean(viewerContextId),
    staleTime: 0,
    // Jobs end while the dialog is open: read their state again.
    refetchInterval: (query) =>
      query.state.data?.agents.some((agent) => runningJobs(agent).length > 0)
        ? 3000
        : false,
  })

  const stopJob = async (agent: ArchivedAgentEntry, job: AgentJob) => {
    setStopping((current) => new Set(current).add(job.id))
    const settled = await settle(
      postAgentJson(
        machineId,
        viewerContextId,
        agent.id,
        "/api/agent/job/stop",
        { jobId: job.id }
      )
    )
    if (!settled.ok) {
      const error = settled.error
      toast.error(errorText(error))
      setStopping((current) => {
        const next = new Set(current)
        next.delete(job.id)
        return next
      })
      return
    }
    await queryClient.invalidateQueries({
      queryKey: smithQueryKeys.archivedAgents(viewerContextId),
    })
  }

  const restoreMutation = useMutation({
    mutationFn: ({ path }: { path: string; next: string }) =>
      fetchJson<RestoreAgentData>(
        buildRequestUrl("/api/agent/restore", {
          machineId,
          contextId: viewerContextId,
        }),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ path }),
        }
      ),
    onSuccess: async (result, { next }) => {
      // The restored agent leaves the list: go on at its neighbor.
      setSelected(next)
      onRestored?.(result)
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: smithQueryKeys.archivedAgents(viewerContextId),
        }),
        queryClient.invalidateQueries({
          queryKey: smithQueryKeys.projectAgentsIndex(
            viewerContextId,
            result.project
          ),
        }),
      ])
    },
  })

  const restore = async (agent: ArchivedAgentEntry) => {
    if (!agent.path || restoreMutation.isPending) return
    const index = visibleAgents.indexOf(agent)
    const next = visibleAgents[index + 1] ?? visibleAgents[index - 1]
    const settled = await settle(
      restoreMutation.mutateAsync({ path: agent.path, next: next?.id ?? "" })
    )
    if (!settled.ok) {
      const error = settled.error
      toast.error(
        error instanceof Error ? error.message : "Failed to restore agent"
      )
      return
    }
    toast.success(`Restored "${agent.title || "New agent"}"`)
  }

  const agents = archivedQuery.data?.agents ?? []
  const jobAgentCount = agents.filter(
    (agent) => runningJobs(agent).length > 0
  ).length
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
  // Agents with running jobs first: they still use the machine.
  const visibleAgents = agents
    .filter(
      (agent) =>
        words.every((word) =>
          `${agent.title}\n${agent.project}`.toLowerCase().includes(word)
        ) &&
        (!project || agent.project === project) &&
        (!jobsOnly || runningJobs(agent).length > 0)
    )
    .sort(
      (left, right) =>
        Number(runningJobs(right).length > 0) -
        Number(runningJobs(left).length > 0)
    )
  const filtered = Boolean(words.length || project || jobsOnly)
  const shownAgents = visibleAgents.slice(0, limit)
  const moreCount = visibleAgents.length - shownAgents.length
  const highlighted =
    (moreCount > 0 && selected === MORE) ||
    shownAgents.some(({ id }) => id === selected)
      ? selected
      : (shownAgents[0]?.id ?? "")
  const showHighlighted = React.useEffectEvent(() =>
    showCommandItem(inputRef.current, highlighted)
  )
  React.useEffect(() => showHighlighted(), [limit])
  const resetList = () => {
    setSelected("")
    setLimit(PAGE_SIZE)
  }
  const restoringPath = restoreMutation.isPending
    ? restoreMutation.variables.path
    : undefined

  let list: React.ReactNode
  if (archivedQuery.isPending) {
    list = (
      <CommandEmpty className="flex justify-center">
        <Spinner />
      </CommandEmpty>
    )
  } else if (archivedQuery.isError) {
    list = (
      <CommandEmpty className="px-3 text-destructive">
        {archivedQuery.error instanceof Error
          ? archivedQuery.error.message
          : "Failed to load archived agents"}
      </CommandEmpty>
    )
  } else if (visibleAgents.length === 0) {
    list = (
      <CommandEmpty className="px-3 text-muted-foreground">
        {filtered ? "No matching agents" : "No archived agents"}
      </CommandEmpty>
    )
  } else {
    list = (
      <CommandGroup
        heading={`${visibleAgents.length.toLocaleString()} ${visibleAgents.length === 1 ? "agent" : "agents"}`}
      >
        {shownAgents.map((agent) => {
          const archivedAt = formatArchivedAt(agent.archivedAt)
          const jobs = runningJobs(agent)
          return (
            <CommandItem
              key={agent.id}
              value={agent.id}
              disabled={!agent.path}
              onSelect={() => void restore(agent)}
              className="items-start gap-3 py-2"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">
                  {agent.title || "New agent"}
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {formatDisplayPath(agent.project)}
                  {archivedAt ? ` · Archived ${archivedAt}` : ""}
                </div>
                {jobs.length > 0 ? (
                  <ul className="mt-1 space-y-0.5">
                    {jobs.map((job) => (
                      <li
                        key={job.id}
                        className="flex min-w-0 items-center gap-2 text-xs"
                      >
                        <span
                          className={cn(
                            "size-1.5 shrink-0 rounded-full",
                            job.state === "input"
                              ? "animate-pulse bg-sky-500"
                              : "bg-success"
                          )}
                        />
                        <span className="min-w-0 truncate">
                          {job.name}
                          {job.state === "input" ? " · waits for input" : ""}
                        </span>
                        <TitleTooltip title={`Stop ${job.name}`}>
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`Stop ${job.name}`}
                            disabled={stopping.has(job.id)}
                            onKeyDown={keepEnter}
                            onClick={(event) => {
                              // Not a click on the row, which restores.
                              event.stopPropagation()
                              void stopJob(agent, job)
                            }}
                          >
                            {stopping.has(job.id) ? (
                              <Spinner size="xs" />
                            ) : (
                              <SquareIcon />
                            )}
                          </Button>
                        </TitleTooltip>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
              {/* What a click or Enter does. A touch screen has no highlight
                  to follow, so there each row says it. */}
              <span
                data-slot="command-shortcut"
                className={cn(
                  "flex h-5 shrink-0 items-center gap-1.5 text-xs text-muted-foreground",
                  restoringPath !== agent.path &&
                    "opacity-0 group-data-selected/command-item:opacity-100 pointer-coarse:opacity-100"
                )}
              >
                {restoringPath === agent.path ? (
                  <Spinner size="xs" />
                ) : (
                  <ArchiveRestoreIcon className="size-3.5" />
                )}
                Restore
              </span>
            </CommandItem>
          )
        })}
        {moreCount > 0 ? (
          <CommandItem
            value={MORE}
            onSelect={() => {
              // Go on at the first new row.
              setSelected(visibleAgents[limit]?.id ?? "")
              setLimit(limit + PAGE_SIZE)
            }}
            className="justify-center py-2 text-muted-foreground"
          >
            Show {Math.min(moreCount, PAGE_SIZE)} more
          </CommandItem>
        ) : null}
      </CommandGroup>
    )
  }

  const body = (
    <Command
      shouldFilter={false}
      loop
      value={highlighted}
      onValueChange={setSelected}
      onKeyDown={(event) => {
        // The list stays open: a held Enter would restore agent after agent.
        if (event.key === "Enter" && event.repeat) event.preventDefault()
      }}
    >
      <CommandInput
        ref={inputRef}
        value={filter}
        onValueChange={(value) => {
          setFilter(value)
          resetList()
        }}
        placeholder="Search archived agents"
        aria-label="Search archived agents"
        className="text-base md:text-sm"
        data-1p-ignore="true"
        data-bwignore="true"
        data-form-type="other"
        data-lpignore="true"
      />
      {project || jobAgentCount > 0 || jobsOnly ? (
        <div className="flex min-w-0 items-center gap-2 px-1 pt-1 text-xs text-muted-foreground">
          {project ? (
            <span className="flex min-w-0 items-center gap-1 pl-2">
              <span className="min-w-0 truncate">
                Only {formatDisplayPath(project)}
              </span>
              <TitleTooltip title="Show all projects">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Show all projects"
                  onKeyDown={keepEnter}
                  onClick={() => {
                    setProject(undefined)
                    resetList()
                    inputRef.current?.focus()
                  }}
                >
                  <XIcon />
                </Button>
              </TitleTooltip>
            </span>
          ) : null}
          {jobAgentCount > 0 || jobsOnly ? (
            <Button
              variant="ghost"
              size={isMobile ? "default" : "sm"}
              aria-pressed={jobsOnly}
              className={cn(
                "shrink-0 gap-1.5",
                jobsOnly && "bg-accent text-accent-foreground"
              )}
              onKeyDown={keepEnter}
              onClick={() => {
                setJobsOnly((current) => !current)
                resetList()
              }}
            >
              <span className="size-1.5 rounded-full bg-success" />
              Running jobs {jobAgentCount}
            </Button>
          ) : null}
        </div>
      ) : null}
      <CommandList className="max-h-[60svh] md:max-h-[min(70vh,32rem)]">
        {list}
      </CommandList>
      <div className="hidden flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/70 px-3 py-2 text-xs text-muted-foreground md:flex">
        <span className="inline-flex items-center gap-1">
          <Kbd>Enter</Kbd> Restore
        </span>
        <span className="inline-flex items-center gap-1">
          <Kbd>Esc</Kbd> Close
        </span>
      </div>
    </Command>
  )
  const description = "Restore an agent to show it in the sidebar again."

  if (isMobile) {
    return (
      <Drawer open={open} onOpenChange={onOpenChange} autoFocus={false}>
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>Archived agents</DrawerTitle>
            <DrawerDescription>{description}</DrawerDescription>
          </DrawerHeader>
          <div className="flex min-h-0 flex-col px-4 pb-4">{body}</div>
        </DrawerContent>
      </Drawer>
    )
  }

  return (
    <CommandDialog
      open={open}
      loading={archivedQuery.isPending}
      onOpenChange={onOpenChange}
      title="Archived agents"
      description={description}
      className="sm:max-w-2xl"
      initialFocus={inputRef}
    >
      {body}
    </CommandDialog>
  )
}

/** Enter on a button in the list presses it, and does not restore the row. */
function keepEnter(event: React.KeyboardEvent) {
  if (event.key === "Enter") event.stopPropagation()
}
