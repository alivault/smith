/**
 * Show the panes of each agent as the user left them, and keep each
 * change (see right-sidebar-layout-storage.ts).
 *
 * The store of the shell stays the live state. When the agent changes, the
 * store gets the agent's layout before the first paint, and shows its
 * conversation. Each change to the store after that is a change of the user,
 * also a change that a shortcut or an agent's `open_file` made: it is also
 * the last used layout, which new agents take. `quietly` runs a change that
 * came by itself (the Browser tab, files that are gone): only the agent
 * keeps it.
 *
 * A window that is too narrow shows one pane; that does not change the
 * layout. The phone layout does not use this store: when the window is wide
 * again, the agent's panes show as they were.
 */
import * as React from "react"

import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { rightSidebarPluginTabs } from "@/features/smith/plugins/registry"
import {
  closeTabs,
  layoutFilePaths,
  layoutForFolder,
  type SidebarLayout,
} from "@/features/smith/right-sidebar-layout"
import {
  changeLayout,
  type DesktopSidebarStore,
} from "@/features/smith/right-sidebar-layout-state"
import {
  rememberAgentSidebar,
  visitAgentSidebar,
} from "@/features/smith/right-sidebar-layout-storage"
import { fileTabRowItem } from "@/features/smith/tab-row"
import { batch, setStoreState } from "@/features/smith/tanstack-store-utils"

type Target = {
  agentId: string | undefined
  machineId: string
}

const EXISTS_LIMIT = 200

function createMemory(sidebarStore: DesktopSidebarStore) {
  // Null while the phone layout shows: nothing is kept.
  let target: Target | null = null
  let quiet = 0
  // The layout as last kept or shown: a change from it is new.
  let seen: SidebarLayout | null = null

  const keep = (byUser: boolean) => {
    const { layout } = sidebarStore.state
    if (!target || seen === layout) return
    seen = layout
    rememberAgentSidebar(target.machineId, target.agentId, layout, byUser)
  }
  const withoutRecord = (change: () => void) => {
    quiet += 1
    try {
      batch(change)
    } finally {
      quiet -= 1
    }
  }

  return {
    /** Show the layout of an agent; null for the phone layout. */
    setTarget: (next: Target | null, continues: boolean) => {
      const before = target
      target = next
      if (!next) return
      const layout = visitAgentSidebar(
        next.machineId,
        next.agentId,
        rightSidebarPluginTabs()
          .filter((tab) => !tab.onDemand)
          .map((tab) => tab.id),
        {
          continued:
            before && continues ? sidebarStore.state.layout : undefined,
          // Not after a reload: the panes then show as they were.
          showConversation:
            before !== null && !continues && before.agentId !== next.agentId,
        }
      )
      withoutRecord(() => {
        setStoreState(sidebarStore, (state) => ({
          ...state,
          layout,
          terminalFocusRequested: false,
          terminalReturn: null,
        }))
      })
      seen = layout
    },
    quietly: (change: () => void) => {
      withoutRecord(change)
      keep(false)
    },
    record: () => {
      if (quiet === 0) keep(true)
    },
  }
}

export function useAgentSidebarLayout({
  machineId,
  agentId,
  continuedAgentRef,
  cwd,
  isMobile,
  viewerContextId,
  sidebarStore,
}: {
  machineId: string
  /** The agent of the route; undefined for a draft. */
  agentId: string | undefined
  /**
   * The agent that takes over from the shown one: the first prompt made it
   * from the draft, or an edit of a message replaced the agent.
   */
  continuedAgentRef: React.RefObject<string | undefined>
  /** The folder of the shown agent; "" while another agent loads. */
  cwd: string
  isMobile: boolean
  viewerContextId: string
  sidebarStore: DesktopSidebarStore
}) {
  const [memory] = React.useState(() => createMemory(sidebarStore))

  React.useLayoutEffect(() => {
    memory.setTarget(
      isMobile ? null : { agentId, machineId },
      Boolean(agentId) && continuedAgentRef.current === agentId
    )
    continuedAgentRef.current = undefined
  }, [agentId, continuedAgentRef, isMobile, machineId, memory])

  // Record even a file that opens immediately after the first layout.
  React.useLayoutEffect(() => {
    const sidebar = sidebarStore.subscribe(memory.record)
    return () => {
      sidebar.unsubscribe()
    }
  }, [memory, sidebarStore])

  // Files of another folder, and files that are gone, close.
  React.useLayoutEffect(() => {
    if (isMobile || !cwd) return
    memory.quietly(() =>
      changeLayout(sidebarStore, (layout) => layoutForFolder(layout, cwd))
    )
    const paths = layoutFilePaths(sidebarStore.state.layout).slice(
      0,
      EXISTS_LIMIT
    )
    if (paths.length === 0 || !viewerContextId) return
    let cancelled = false
    void fetchJson<{ files: Record<string, string | null> }>(
      buildRequestUrl("/api/files/exists", {
        machineId,
        contextId: viewerContextId,
      }),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cwd, paths }),
      }
    )
      .then((response) => {
        if (cancelled) return
        const missing = paths.filter((path) => !response.files[path])
        if (missing.length === 0) return
        memory.quietly(() =>
          changeLayout(sidebarStore, (layout) =>
            closeTabs(layout, missing.map(fileTabRowItem))
          )
        )
      })
      .catch(() => {
        // An offline machine keeps the tabs; the viewer shows the error.
      })
    return () => {
      cancelled = true
    }
  }, [agentId, cwd, isMobile, machineId, memory, sidebarStore, viewerContextId])

  return memory.quietly
}
