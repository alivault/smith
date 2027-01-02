import * as React from "react"

import { TitleTooltip } from "@/components/ui/tooltip"
import type { AgentJob, AgentListEntry } from "@/lib/smith/api"
import { cn } from "@/lib/utils"

export type SidebarAgentJobsActions = {
  machineId: string
  openJob: (entry: AgentListEntry, job: AgentJob) => void
}

export const SidebarAgentJobsContext =
  React.createContext<SidebarAgentJobsActions | null>(null)

export const JOB_DOT_CUTOUT_CLASS =
  "cutout [--cutout-at:calc(100%-1px)_calc(100%-1px)] [--cutout-r:6px]"

export function shownAgentJobs(jobs: Array<AgentJob> | undefined) {
  return (jobs ?? []).filter((job) => job.state !== "failed")
}

const STATE_LABELS: Record<AgentJob["state"], string> = {
  running: "running",
  input: "waits for input",
  failed: "failed",
}

function jobLabel(job: AgentJob) {
  return `${job.name}: ${STATE_LABELS[job.state]}`
}

function dotClassName(state: AgentJob["state"]) {
  switch (state) {
    case "running":
      return "bg-success"
    case "input":
      return "animate-pulse bg-sky-500"
    case "failed":
      return "bg-destructive"
  }
}

export function SidebarAgentJobBadge({
  entry,
  corner,
}: {
  entry: AgentListEntry
  corner: boolean
}) {
  const actions = React.useContext(SidebarAgentJobsContext)
  const jobs = shownAgentJobs(entry.jobs)
  if (jobs.length === 0) return null
  const ordered = [
    ...jobs.filter((job) => job.state !== "running"),
    ...jobs.filter((job) => job.state === "running"),
  ]
  const first = ordered[0]
  const label =
    ordered.length === 1 ? jobLabel(first) : `${ordered.length} jobs`
  return (
    <span className="pointer-events-none absolute top-(--sidebar-row-icon-top) left-(--agent-slot-left) z-10 size-(--sidebar-icon)">
      <TitleTooltip
        title={label}
        rows={
          ordered.length > 1
            ? ordered.map((job) => ({ title: jobLabel(job) }))
            : undefined
        }
        side="right"
      >
        <button
          type="button"
          aria-label={
            ordered.length === 1
              ? `Show job ${label}`
              : `Show jobs: ${ordered.map(jobLabel).join(", ")}`
          }
          className={cn(
            "pointer-events-auto absolute flex items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
            corner ? "-right-1 -bottom-1 size-2.5" : "inset-0 m-auto size-3"
          )}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            actions?.openJob(entry, first)
          }}
        >
          <span
            className={cn(
              "block rounded-full",
              "size-2",
              dotClassName(first.state)
            )}
          />
        </button>
      </TitleTooltip>
    </span>
  )
}
