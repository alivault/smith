/**
 * Links to Linear issues: in Markdown (identifiers such as `ABC-123` of the
 * workspace's teams, and Linear issue URLs) and in the agent header (the
 * ticket chip of an agent that works on an issue). A hover card shows the
 * title, the status, and the assignee.
 *
 * The team keys come from the hub one time per page (`/api/linear/keys`),
 * in a small store, so the Markdown renderer needs no query per message.
 */
import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import { TicketIcon } from "lucide-react"

import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card"
import { Spinner } from "@/components/ui/spinner"
import { useAgentInfo } from "@/features/smith/agent/agent-lineage"
import { fetchJson } from "@/features/smith/app-shell-utils"
import {
  linearKeys,
  linearUrl,
  type LinearIssueSummary,
} from "@/features/smith/linear-data"
import { LinearStateIcon } from "@/features/smith/linear-icons"
import { cn } from "@/lib/utils"

type LinearKeys = { teamKeys: Array<string>; urlKey: string }

const EMPTY_KEYS: LinearKeys = { teamKeys: [], urlKey: "" }
let keys: LinearKeys = EMPTY_KEYS
let loading: Promise<void> | undefined
let loadedAt = 0
const listeners = new Set<() => void>()
const KEYS_TTL_MS = 10 * 60_000

/** Load the team keys again, for example after a new connection. */
export function refreshLinearKeys() {
  loading = fetchJson<{ ok: true } & LinearKeys>(linearUrl("keys", "default"))
    .then(
      (data) => {
        keys = { teamKeys: data.teamKeys, urlKey: data.urlKey }
      },
      () => {
        keys = EMPTY_KEYS
      }
    )
    .finally(() => {
      loadedAt = Date.now()
      loading = undefined
      for (const listener of listeners) listener()
    })
  return loading
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (!loading && Date.now() - loadedAt > KEYS_TTL_MS) void refreshLinearKeys()
  return () => listeners.delete(listener)
}

/** The team keys and the workspace URL key; empty until they load. */
export function useLinearLinkKeys() {
  return React.useSyncExternalStore(
    subscribe,
    () => keys,
    () => EMPTY_KEYS
  )
}

function IssueCard({ identifier }: { identifier: string }) {
  const query = useQuery({
    queryKey: linearKeys.card(identifier),
    queryFn: () =>
      fetchJson<{ ok: true; issue: LinearIssueSummary }>(
        linearUrl("card", "default", { id: identifier })
      ),
    staleTime: 60_000,
    retry: false,
  })
  const issue = query.data?.issue
  if (query.isPending)
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Spinner size="xs" /> {identifier}
      </div>
    )
  if (!issue)
    return (
      <div className="text-xs text-muted-foreground">
        {identifier}: {query.error ? query.error.message : "Not found"}
      </div>
    )
  return (
    <div className="grid gap-1.5">
      <div className="text-xs text-muted-foreground tabular-nums">
        {issue.identifier}
        {issue.team ? ` · ${issue.team.name}` : ""}
      </div>
      <div className="text-sm leading-5 font-semibold">{issue.title}</div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        {issue.state ? (
          <span className="inline-flex items-center gap-1">
            <LinearStateIcon state={issue.state} className="size-3" />
            {issue.state.name}
          </span>
        ) : null}
        <span>{issue.assignee ? issue.assignee.name : "No assignee"}</span>
        {issue.delegate ? (
          <span>· delegated to {issue.delegate.name}</span>
        ) : null}
      </div>
    </div>
  )
}

/** A link to a Linear issue, with its card on hover. */
export function LinearIssueAnchor({
  identifier,
  href,
  children,
  className,
}: {
  identifier: string
  href: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <HoverCard>
      <HoverCardTrigger
        delay={400}
        closeDelay={100}
        render={
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            data-linear-issue={identifier}
            className={className}
          />
        }
      >
        {children}
      </HoverCardTrigger>
      <HoverCardContent align="start" className="w-80">
        <IssueCard identifier={identifier} />
      </HoverCardContent>
    </HoverCard>
  )
}

/** The ticket chip of the agent header: the agent's Linear issue. */
export function HeaderLinearChip({
  viewerContextId,
  agentId,
  className,
}: {
  viewerContextId: string
  agentId?: string
  className?: string
}) {
  const issue = useAgentInfo(viewerContextId, agentId)?.linearIssue
  if (!issue) return null
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground",
        className
      )}
    >
      <LinearIssueAnchor
        identifier={issue.identifier}
        href={issue.url}
        className="inline-flex shrink-0 items-center gap-1 rounded-sm text-xs whitespace-nowrap text-muted-foreground no-underline outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <TicketIcon className="size-3" />
        <span className="tabular-nums">{issue.identifier}</span>
      </LinearIssueAnchor>
    </span>
  )
}
