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
  let target: Target | null = null
  let quiet = 0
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
  agentId: string | undefined
  continuedAgentRef: React.RefObject<string | undefined>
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

  React.useLayoutEffect(() => {
    const sidebar = sidebarStore.subscribe(memory.record)
    return () => {
      sidebar.unsubscribe()
    }
  }, [memory, sidebarStore])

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
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [agentId, cwd, isMobile, machineId, memory, sidebarStore, viewerContextId])

  return memory.quietly
}
