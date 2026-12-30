/**
 * Live GitHub data and the agent wake (server `github-watch.ts`).
 *
 * - `useGitHubLive`: while the page shows GitHub data of a folder, tell the
 *   server about every minute. The server polls the repository and sends
 *   `github_changed` when its pull requests change. A hidden page does not
 *   tell it, so the server stops after a few minutes.
 * - `WakeMenu`: a bell that turns on the wake of an agent for the pull
 *   request of its branch; `WakeSubMenu` is the same in another menu.
 */
import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { BellIcon, BellRingIcon } from "lucide-react"

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { TitleTooltip } from "@/components/ui/tooltip"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { useMachineFeature } from "@/features/smith/machine-store"
import { getErrorMessage } from "@/features/smith/right-sidebar-shared"
import type { GhWakeEvents, GhWakeResponse } from "@/lib/smith/api"
import { useMachineId } from "@/lib/smith/machine-context"
import { toast } from "@/lib/smith/toast"
import { cn } from "@/lib/utils"

const VIEW_INTERVAL_MS = 60_000

type GhWakeData = Extract<GhWakeResponse, { ok: true }>

function pageVisible() {
  return (
    typeof document === "undefined" || document.visibilityState === "visible"
  )
}

/** Keep the server polling GitHub for `cwd` while this shows. */
export function useGitHubLive({
  viewerContextId,
  cwd,
  enabled,
}: {
  viewerContextId: string
  cwd: string
  enabled: boolean
}) {
  const machineId = useMachineId()
  const available = useMachineFeature("github-live")
  const active = Boolean(enabled && available && viewerContextId && cwd)
  React.useEffect(() => {
    if (!active) return
    let last = 0
    const view = () => {
      if (!pageVisible() || Date.now() - last < VIEW_INTERVAL_MS / 2) return
      last = Date.now()
      void fetchJson(
        buildRequestUrl("/api/gh-watch/view", {
          machineId,
          contextId: viewerContextId,
        }),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cwd }),
        }
      ).catch(() => undefined)
    }
    view()
    const timer = window.setInterval(view, VIEW_INTERVAL_MS)
    document.addEventListener("visibilitychange", view)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", view)
    }
  }, [active, machineId, viewerContextId, cwd])
}

export function wakeQueryKey(viewerContextId: string, agentId: string) {
  return ["smith", "gh-wake", viewerContextId, agentId] as const
}

export function useWake({
  viewerContextId,
  agentId,
  enabled,
}: {
  viewerContextId: string
  agentId: string | undefined
  enabled: boolean
}) {
  const machineId = useMachineId()
  const available = useMachineFeature("github-live")
  return useQuery({
    queryKey: wakeQueryKey(viewerContextId, agentId ?? ""),
    queryFn: async () =>
      (
        await fetchJson<GhWakeData>(
          buildRequestUrl(
            `/api/gh-wake?${new URLSearchParams({ agentId: agentId ?? "" }).toString()}`,
            { machineId, contextId: viewerContextId }
          )
        )
      ).wake,
    enabled: Boolean(enabled && available && viewerContextId && agentId),
    staleTime: 60_000,
    retry: false,
  })
}

const EVENT_LABELS: Array<[keyof GhWakeEvents, string]> = [
  ["ci", "CI fails"],
  ["comments", "A new review comment arrives"],
  ["state", "The PR is merged or closed"],
]

export function wakeTitle(events: GhWakeEvents | undefined) {
  const on = EVENT_LABELS.filter(([key]) => events?.[key]).map(([, label]) =>
    label.toLowerCase()
  )
  return on.length > 0
    ? `Wakes the agent when ${on.join(", or ")}.`
    : "Wake the agent on events of this pull request."
}

/** A bell with the wake events of an agent for pull request `number`. */
/** What wakes an agent for one pull request, and a way to change it. */
function useWakeEvents({
  viewerContextId,
  agentId,
  number,
}: {
  viewerContextId: string
  agentId: string
  number: number
}) {
  const machineId = useMachineId()
  const queryClient = useQueryClient()
  const available = useMachineFeature("github-live")
  const wake = useWake({ viewerContextId, agentId, enabled: Boolean(agentId) })
  const current = wake.data?.number === number ? wake.data.events : undefined
  const change = useMutation({
    mutationFn: async (events: GhWakeEvents) =>
      (
        await fetchJson<GhWakeData>(
          buildRequestUrl("/api/gh-wake", {
            machineId,
            contextId: viewerContextId,
          }),
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ agentId, number, events }),
          }
        )
      ).wake,
    onSuccess: (data) =>
      queryClient.setQueryData(wakeQueryKey(viewerContextId, agentId), data),
    onError: (error) =>
      toast.error(getErrorMessage(error, "Could not change the wake")),
  })
  return {
    available,
    current,
    on: Boolean(current && (current.ci || current.comments || current.state)),
    pending: change.isPending,
    change: change.mutate,
  }
}

function WakeItems({
  current,
  pending,
  change,
}: Pick<ReturnType<typeof useWakeEvents>, "current" | "pending" | "change">) {
  const events: GhWakeEvents = current ?? {
    ci: false,
    comments: false,
    state: false,
  }
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>Wake this agent when</DropdownMenuLabel>
      {EVENT_LABELS.map(([key, text]) => (
        <DropdownMenuCheckboxItem
          key={key}
          checked={events[key]}
          disabled={pending}
          closeOnClick={false}
          onCheckedChange={(checked) => change({ ...events, [key]: checked })}
        >
          {text}
        </DropdownMenuCheckboxItem>
      ))}
    </DropdownMenuGroup>
  )
}

/** The bell of an agent for the pull request of its branch. */
export function WakeMenu({
  viewerContextId,
  agentId,
  number,
  className,
}: {
  viewerContextId: string
  agentId: string
  number: number
  className?: string
}) {
  const wake = useWakeEvents({ viewerContextId, agentId, number })
  if (!wake.available) return null
  const Icon = wake.on ? BellRingIcon : BellIcon
  return (
    <DropdownMenu>
      <TitleTooltip title={wakeTitle(wake.current)}>
        <DropdownMenuTrigger
          aria-label="Wake this agent"
          className={cn(
            "inline-flex shrink-0 items-center gap-1 rounded-sm text-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
            wake.on
              ? "text-amber-600 dark:text-amber-400"
              : "text-muted-foreground",
            className
          )}
        >
          <Icon className="size-3" />
        </DropdownMenuTrigger>
      </TitleTooltip>
      <DropdownMenuContent align="start" className="w-64">
        <WakeItems {...wake} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The same as a submenu, in the menu of the agent in the GitHub tab. */
export function WakeSubMenu(props: {
  viewerContextId: string
  agentId: string
  number: number
}) {
  const wake = useWakeEvents(props)
  if (!wake.available) return null
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        {wake.on ? (
          <BellRingIcon className="text-amber-600 dark:text-amber-400" />
        ) : (
          <BellIcon />
        )}
        {wake.on ? "Wakes on changes" : "Wake on changes"}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-64">
        <WakeItems {...wake} />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}
