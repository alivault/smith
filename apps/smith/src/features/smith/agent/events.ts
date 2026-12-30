import * as React from "react"

import type { AgentListEntry } from "@/lib/smith/api"
import type { RightSidebarTabValue } from "@/features/smith/right-sidebar-types"
import type { TabsChange } from "@/features/smith/tabs-request"

/**
 * Small window events that connect parts of the client that do not share
 * state: the event stream, tool cards, the side panels, and the app shell.
 */
export type SmithEventMap = {
  /** An agent's extension state changed on the server. */
  "smith:agent-extensions": { agentId: string; kind?: string }
  /** Select an agent, for example a subagent. */
  "smith:open-agent": { agentId: string }
  /** An item of an agent's context menu that is not in the sidebar. */
  "smith:agent-menu": {
    machineId: string
    entry: AgentListEntry
    action: "pin" | "rename" | "read" | "unread" | "archive" | "removeWorktree"
  }
  /**
   * An agent started or opened a dev server: the Preview can show it. The
   * address is saved already; the shell of the machine may open the tab.
   */
  "smith:preview-available": {
    machineId: string
    agentId: string
    cwd: string
    port: number
    path: string
    /** The name of the job that printed it, or "Agent browser". */
    label?: string
    /** The user asked for it, as with a click on a job: show it always. */
    open?: boolean
  }
  /**
   * The user opens a file of an agent, as with a click on a path in the
   * conversation. `path` is relative to the agent's folder. The shell that
   * shows the agent opens it in the file viewer and shows the lines.
   */
  "smith:open-file": {
    machineId: string
    agentId: string
    path: string
    line?: number
    endLine?: number
    /** A pinned tab, not the preview tab. */
    pin?: boolean
  }
  /**
   * An agent called `open_file` (server event `open_file`). The shell that
   * shows the agent opens the file, or shows a notice when the user looks
   * at something else.
   */
  "smith:agent-open-file": {
    machineId: string
    agentId: string
    cwd: string
    path: string
    line?: number
    endLine?: number
    note?: string
    callId: string
  }
  /**
   * An agent called `tabs` (server event `tabs_request`): the shell that shows
   * the agent answers.
   */
  "smith:tabs-request": {
    machineId: string
    id: string
    agentId: string
    changes?: Array<TabsChange>
  }
  /**
   * Show the message of a history entry in the conversation, also when it is
   * not loaded. The entry of a tool result shows its tool call.
   */
  "smith:show-message": { machineId: string; agentId: string; entryId: string }
  /** Attach images to the message that the user writes, as a paste does. */
  "smith:add-images": {
    machineId: string
    agentId: string
    files: Array<File>
  }
  /** Show a right sidebar tab. */
  "smith:open-sidebar-tab": {
    tab: Exclude<RightSidebarTabValue, "document">
  }
  /** Open a pull request in the GitHub tab (see `right-sidebar-prs-data.ts`). */
  "smith:open-github-item": { machineId: string }
  /** Show a background job in the Terminal tab. */
  "smith:open-job-terminal": { jobId: string }
  /** Show a job's row in the Background jobs tab. */
  "smith:reveal-job": { jobId: string }
  /** The repository of a folder of a machine changed. */
  "smith:git-changed": {
    machineId: string
    cwd: string
    repositoryRoot?: string
  }
  /** Another device changed the shared sidebar layout in local storage. */
  "smith:sidebar-state": {
    machineId: string
    changed: Array<
      "projects" | "pinnedAgentKeys" | "collapsedProjects" | "pinOrder"
    >
  }
  /**
   * An agent or `smith open` asked the open pages to show an agent or a
   * project (server event `ui_show`, see `features/smith/ui-show.ts`).
   */
  "smith:ui-show": {
    id: string
    machineId: string
    project?: string
    agentId?: string
  }
  /** Open a page of agent settings in the settings dialog. */
  "smith:open-agent-settings": { page?: string }
  /** Open the inbox palette. */
  "smith:open-inbox": Record<string, never>
  /** Open the machines palette. */
  "smith:open-machines": Record<string, never>
  /** Ask to remove a machine from the hub. */
  "smith:remove-machine": { machineId: string }
  /** Open the dialog that adds a machine (`machine-setup-dialog.tsx`). */
  "smith:add-machine": { target?: string }
  /** Open the dialog that repairs the connection of a machine. */
  "smith:repair-machine": { machineId: string }
  /** Open the dialog that moves a project folder of a machine. */
  "smith:move-project": { machineId: string; project: string }
  /** Open the dialog that imports cookies from the user's browser. */
  "smith:open-cookie-import": { machineId: string }
  /** Open the resources dialog of the shown machine. */
  "smith:open-resources": Record<string, never>
  /**
   * Open the archived agents dialog of the shown machine. With `jobs`, it
   * shows only agents with running jobs; with `project`, only that project.
   */
  "smith:open-archived-agents": { project?: string; jobs?: boolean }
}

export function emitSmithEvent<K extends keyof SmithEventMap>(
  name: K,
  detail: SmithEventMap[K]
) {
  if (typeof window === "undefined") return
  window.dispatchEvent(new CustomEvent(name, { detail }))
}

const pendingJobTerminals: Array<{ jobId: string; agentId?: string }> = []

/**
 * Show a job in the Terminal tab. Its panel may mount after this call, so
 * the request also waits in a queue that the panel reads when it mounts.
 * With `agentId`, only the panel of that agent shows the job: use it when
 * the call also selects the agent, so the panel of the agent before does
 * not take the request.
 */
export function openJobTerminal(jobId: string, agentId?: string) {
  if (!pendingJobTerminals.some((entry) => entry.jobId === jobId))
    pendingJobTerminals.push({ jobId, ...(agentId ? { agentId } : {}) })
  emitSmithEvent("smith:open-job-terminal", { jobId })
}

/** Whether a job waits for the panel of an agent. */
export function hasPendingJobTerminal(agentId: string | undefined) {
  return pendingJobTerminals.some(
    (entry) => !entry.agentId || entry.agentId === agentId
  )
}

/** The queued jobs for the panel of an agent. Others stay in the queue. */
export function takePendingJobTerminals(agentId: string | undefined) {
  const taken: Array<string> = []
  for (let index = pendingJobTerminals.length - 1; index >= 0; index--) {
    const entry = pendingJobTerminals[index]
    if (entry.agentId && entry.agentId !== agentId) continue
    taken.unshift(entry.jobId)
    pendingJobTerminals.splice(index, 1)
  }
  return taken
}

let pendingRevealJob: { jobId: string; at: number } | undefined

/**
 * Show a job's row in the Jobs tab: open the tab and scroll to the row. The
 * tab may mount after this call (for example after a change of agent), so
 * the request also waits for a few seconds for the tab that has the job.
 */
export function revealJob(jobId: string) {
  pendingRevealJob = { jobId, at: Date.now() }
  emitSmithEvent("smith:open-sidebar-tab", { tab: "plugin:jobs" })
  emitSmithEvent("smith:reveal-job", { jobId })
}

/** The job to show, when it is one of `jobIds`. It is taken one time. */
export function takePendingRevealJob(jobIds: ReadonlyArray<string>) {
  const pending = pendingRevealJob
  if (!pending) return undefined
  if (Date.now() - pending.at > 10_000) {
    pendingRevealJob = undefined
    return undefined
  }
  if (!jobIds.includes(pending.jobId)) return undefined
  pendingRevealJob = undefined
  return pending.jobId
}

export function useSmithEvent<K extends keyof SmithEventMap>(
  name: K,
  handler: (detail: SmithEventMap[K]) => void
) {
  const onEvent = React.useEffectEvent(handler)
  React.useEffect(() => {
    const listener = (event: Event) => {
      onEvent((event as CustomEvent<SmithEventMap[K]>).detail)
    }
    window.addEventListener(name, listener)
    return () => window.removeEventListener(name, listener)
  }, [name])
}
