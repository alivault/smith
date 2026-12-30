import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import { NotebookTextIcon, Trash2Icon } from "lucide-react"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  agentExtensionsQueryKey,
  useAgentExtensions,
  type AgentExtensionState,
} from "@/features/smith/agent/agent-extensions"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import {
  clearScratchDescription,
  formatBytes,
  scratchEntriesFrom,
  withoutScratchEntries,
  type ScratchEntry,
} from "./scratchpad-state"
import {
  errorText,
  IconAction,
  relativeTime,
  TextDialog,
  useNow,
  REVEAL_ON_HOVER,
} from "@/features/smith/agent/shared"
import { toolArgs, toolDetails } from "@/features/smith/tool-renderers/registry"
import type { RightSidebarPluginProps, SmithWebPlugin } from "./contract"
import { useMachineId } from "@/lib/smith/machine-context"
import { toast } from "@/lib/smith/toast"
import { cn } from "@/lib/utils"

/**
 * Deletes one entry (`id`) or all of them, and shows it at once. A failed
 * delete comes back with the next read.
 */
function useScratchDelete(viewerContextId: string, agentId: string) {
  const machineId = useMachineId()
  const queryClient = useQueryClient()
  const queryKey = agentExtensionsQueryKey(viewerContextId, agentId)
  return async (target: { id: string } | "all") => {
    void queryClient.cancelQueries({ queryKey })
    queryClient.setQueryData<AgentExtensionState>(queryKey, (state) =>
      state
        ? withoutScratchEntries(
            state,
            target === "all" ? "all" : new Set([target.id])
          )
        : state
    )
    try {
      await fetchJson(
        buildRequestUrl("/api/agent/scratch", {
          machineId,
          contextId: viewerContextId,
          agentId,
          searchParams: target === "all" ? { all: "1" } : { id: target.id },
        }),
        { method: "DELETE" }
      )
    } catch (error) {
      toast.error(errorText(error))
    } finally {
      void queryClient.invalidateQueries({ queryKey })
    }
  }
}

type ScratchProps = {
  agentId: string
  state: Record<string, unknown>
  viewerContextId: string
}

function ScratchSection({ agentId, state, viewerContextId }: ScratchProps) {
  const entries = scratchEntriesFrom(state)
  const [open, setOpen] = React.useState<ScratchEntry | null>(null)
  const remove = useScratchDelete(viewerContextId, agentId)
  const now = useNow(30_000)
  return (
    <>
      <ul className="space-y-0.5">
        {entries.map((entry) => (
          <li
            key={entry.id}
            className="group/row flex h-7 min-w-0 items-center gap-0.5 rounded-md hover:bg-muted/50"
          >
            <button
              type="button"
              aria-label={`Show ${entry.name}`}
              className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-md pl-1.5 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              onClick={() => setOpen(entry)}
            >
              <NotebookTextIcon
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
              />
              <span className="min-w-0 flex-1 truncate">{entry.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {formatBytes(entry.bytes)} ·{" "}
                {relativeTime(entry.createdAt, now).replace(/ ago$/, "")}
              </span>
            </button>
            <IconAction
              label={`Delete ${entry.name}`}
              icon={<Trash2Icon />}
              size="icon-xs"
              tone="destructive"
              className={cn(
                "shrink-0 group-focus-within/row:opacity-100",
                REVEAL_ON_HOVER
              )}
              onClick={() => void remove({ id: entry.id })}
            />
          </li>
        ))}
      </ul>
      {open ? (
        <TextDialog
          open
          onOpenChange={(next) => {
            if (!next) setOpen(null)
          }}
          title={`${open.name} · ${open.lines} ${open.lines === 1 ? "line" : "lines"}`}
          path="/api/agent/scratch"
          searchParams={{ id: open.id }}
          agentId={agentId}
          viewerContextId={viewerContextId}
        />
      ) : null}
    </>
  )
}

function ScratchActions({ agentId, state, viewerContextId }: ScratchProps) {
  const count = scratchEntriesFrom(state).length
  const [confirming, setConfirming] = React.useState(false)
  const remove = useScratchDelete(viewerContextId, agentId)
  if (count === 0) return null
  return (
    <>
      <IconAction
        label="Clear the scratchpad"
        icon={<Trash2Icon />}
        tone="destructive"
        onClick={() => setConfirming(true)}
      />
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Clear the scratchpad?</AlertDialogTitle>
            <AlertDialogDescription>
              {clearScratchDescription(count)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setConfirming(false)
                void remove("all")
              }}
            >
              Clear
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

function ScratchpadPanel({
  agentId,
  active,
  viewerContextId,
}: RightSidebarPluginProps) {
  const query = useAgentExtensions(
    viewerContextId,
    agentId,
    active && Boolean(agentId)
  )
  if (!agentId) return null
  const state = query.data ?? {}
  const entries = scratchEntriesFrom(state)
  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <header className="flex shrink-0 items-center gap-2 border-b border-border/60 px-3 py-2">
        <NotebookTextIcon
          aria-hidden="true"
          className="size-4 text-muted-foreground"
        />
        <h2 className="text-sm font-medium">Scratchpad</h2>
        {entries.length > 0 ? (
          <span className="text-xs text-muted-foreground">
            {entries.length} {entries.length === 1 ? "entry" : "entries"}
          </span>
        ) : null}
        <ScratchActions
          agentId={agentId}
          state={state}
          viewerContextId={viewerContextId}
        />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {entries.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">
            No saved output yet. Large tool output and files the agent saves
            appear here.
          </p>
        ) : (
          <ScratchSection
            agentId={agentId}
            state={state}
            viewerContextId={viewerContextId}
          />
        )}
      </div>
    </div>
  )
}

export const scratchpadWebPlugin: SmithWebPlugin = {
  id: "scratchpad",
  contribute(contributions) {
    contributions.rightSidebarTab({
      id: "plugin:scratchpad",
      title: "Scratchpad",
      keywords: ["notes"],
      icon: <NotebookTextIcon />,
      requiresAgent: true,
      Component: ScratchpadPanel,
    })

    contributions.toolRenderer("scratch_put", {
      summary(block) {
        const details = toolDetails<ScratchEntry>(block)
        const name = toolArgs(block).name
        return [details.id, typeof name === "string" ? name : ""]
          .filter(Boolean)
          .join(" · ")
      },
    })

    contributions.toolRenderer("scratch_get", {
      summary(block) {
        const args = toolArgs(block)
        return [
          typeof args.id === "string" ? args.id : "",
          typeof args.grep === "string" ? `grep ${args.grep}` : "",
        ]
          .filter(Boolean)
          .join(" · ")
      },
    })
  },
}
