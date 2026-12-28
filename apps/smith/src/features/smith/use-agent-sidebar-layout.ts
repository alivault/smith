/**
 * Show the panes of each agent as the user left them, and keep each
 * change (see right-sidebar-layout-storage.ts).
 *
 * The stores of the shell stay the live state. When the agent changes, the
 * stores get the agent's sidebar before the first paint. Each change to the
 * stores after that is a change of the user, also a change that a shortcut
 * or an agent's `open_file` made: it is also the last used sidebar, which
 * new agents take. `quietly` runs a change that came by itself (the Browser
 * tab, files that are gone): only the agent keeps it.
 *
 * The shell layout can hide an open sidebar when the window is too narrow;
 * that does not change `gitPanelOpen`, so it is not kept. The phone layout
 * does not use these stores: when the window is wide again, the agent's
 * sidebar shows as it was.
 */
import * as React from "react"

import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { rightSidebarPluginTabs } from "@/features/smith/plugins/registry"
import {
  closeTabs,
  layoutFilePaths,
  layoutForFolder,
  toolWidth,
} from "@/features/smith/right-sidebar-layout"
import {
  changeLayout,
  type DesktopSidebarStore,
} from "@/features/smith/right-sidebar-layout-state"
import {
  rememberAgentSidebar,
  visitAgentSidebar,
  type StoredSidebar,
} from "@/features/smith/right-sidebar-layout-storage"
import { fileTabRowItem } from "@/features/smith/tab-row"
import {
  batch,
  setStoreField,
  setStoreState,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"

type OpenState = { gitPanelOpen: boolean }

type Target = {
  agentId: string | undefined
  machineId: string
}

const EXISTS_LIMIT = 200

function createMemory(
  appUiStore: SmithStore<OpenState>,
  sidebarStore: DesktopSidebarStore
) {
  // Null while the phone layout shows: nothing is kept.
  let target: Target | null = null
  let quiet = 0
  // The stores as last kept or shown: a change from it is new.
  let seen: StoredSidebar | null = null

  const current = (): StoredSidebar => ({
    open: appUiStore.state.gitPanelOpen,
    layout: sidebarStore.state.layout,
  })
  const keep = (byUser: boolean) => {
    if (!target) return
    const next = current()
    if (seen?.open === next.open && seen.layout === next.layout) return
    const resized =
      seen !== null && toolWidth(seen.layout) !== toolWidth(next.layout)
    seen = next
    rememberAgentSidebar(
      target.machineId,
      target.agentId,
      next,
      byUser,
      resized
    )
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
    /** Show the sidebar of an agent; null for the phone layout. */
    setTarget: (next: Target | null, continues: boolean) => {
      const continued = target && next && continues ? current() : undefined
      target = next
      if (!next) return
      const sidebar = visitAgentSidebar(
        next.machineId,
        next.agentId,
        rightSidebarPluginTabs().map((tab) => tab.id),
        continued
      )
      withoutRecord(() => {
        setStoreField(appUiStore, "gitPanelOpen", sidebar.open)
        setStoreState(sidebarStore, (state) => ({
          ...state,
          layout: sidebar.layout,
          terminalFocusRequested: false,
          terminalOpenedSidebar: false,
        }))
      })
      seen = current()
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
  appUiStore,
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
  appUiStore: SmithStore<OpenState>
  sidebarStore: DesktopSidebarStore
}) {
  const [memory] = React.useState(() => createMemory(appUiStore, sidebarStore))

  React.useLayoutEffect(() => {
    memory.setTarget(
      isMobile ? null : { agentId, machineId },
      Boolean(agentId) && continuedAgentRef.current === agentId
    )
    continuedAgentRef.current = undefined
  }, [agentId, continuedAgentRef, isMobile, machineId, memory])

  // Record even a file that opens immediately after the first layout.
  React.useLayoutEffect(() => {
    const appUi = appUiStore.subscribe(memory.record)
    const sidebar = sidebarStore.subscribe(memory.record)
    return () => {
      appUi.unsubscribe()
      sidebar.unsubscribe()
    }
  }, [appUiStore, memory, sidebarStore])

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
