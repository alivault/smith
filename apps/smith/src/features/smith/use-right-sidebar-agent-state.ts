/**
 * Show the right sidebar of each agent as the user left it, and keep each
 * change of the user (see right-sidebar-agent-state.ts).
 *
 * The stores of the shell stay the live state. When the agent changes, the
 * stores get the agent's choice before the first paint. Each change to the
 * stores after that is a choice of the user, also a change that a shortcut,
 * an agent's `open_file`, or the Browser made: it is kept for the agent.
 * The shell layout can hide an open sidebar when the window is too narrow;
 * that does not change `gitPanelOpen`, so it is not kept.
 *
 * The phone layout keeps its tab row as before: it keeps the last choice
 * only, and does not show the choice of each agent.
 */
import * as React from "react"

import type { AppShellRightSidebarState } from "@/features/smith/app-shell-right-sidebar-state"
import { selectRightSidebarVisibleFileTabs } from "@/features/smith/app-shell-right-sidebar-state"
import {
  readRightSidebarChoice,
  rememberRightSidebarChoice,
  resolveSidebarTab,
  sameChoice,
  visitRightSidebar,
  type RightSidebarChoice,
} from "@/features/smith/right-sidebar-agent-state"
import {
  selectedSidebarItem,
  sidebarItemChange,
} from "@/features/smith/tab-row"
import {
  batch,
  setStoreField,
  setStoreState,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"

type OpenState = { gitPanelOpen: boolean }

function choiceOfStores(
  appUiStore: SmithStore<OpenState>,
  rightSidebarStore: SmithStore<AppShellRightSidebarState>
): RightSidebarChoice {
  const sidebar = rightSidebarStore.state
  return {
    open: appUiStore.state.gitPanelOpen,
    tab: selectedSidebarItem({
      sidebarTab: sidebar.activeTab,
      activeFilePath: sidebar.fileActivePath,
      activeCommitDiffKey: sidebar.activeCommitDiffKey,
    }),
  }
}

type Target = {
  agentId: string | undefined
  isMobile: boolean
  machineId: string
}

function createMemory(
  appUiStore: SmithStore<OpenState>,
  rightSidebarStore: SmithStore<AppShellRightSidebarState>,
  initialTarget: Target
) {
  let target = initialTarget
  let quiet = 0
  // The stores as last kept or shown: a change from it is a choice.
  let seen: RightSidebarChoice | null = null

  const quietly = (change: () => void) => {
    quiet += 1
    try {
      batch(change)
    } finally {
      quiet -= 1
    }
    seen = choiceOfStores(appUiStore, rightSidebarStore)
  }
  // Show a choice in the stores. The tab of a file that has no tab in the
  // project shows Changes; a missing commit diff is left to the sidebar,
  // which has the commit diff tabs.
  const show = (
    { open, tab }: RightSidebarChoice,
    { withOpen = true } = {}
  ) => {
    if (withOpen) setStoreField(appUiStore, "gitPanelOpen", open)
    const change = sidebarItemChange(
      resolveSidebarTab(tab, {
        fileTabs: selectRightSidebarVisibleFileTabs(rightSidebarStore.state),
      })
    )
    setStoreState(rightSidebarStore, (current) => {
      const next = {
        activeTab: change.sidebarTab ?? current.activeTab,
        fileActivePath: change.activeFilePath ?? current.fileActivePath,
        activeCommitDiffKey:
          change.activeCommitDiffKey ?? current.activeCommitDiffKey,
      }
      return next.activeTab === current.activeTab &&
        next.fileActivePath === current.fileActivePath &&
        next.activeCommitDiffKey === current.activeCommitDiffKey
        ? current
        : { ...current, ...next }
    })
  }
  const choice = () => readRightSidebarChoice(target.machineId, target.agentId)

  return {
    /** Go to an agent: on the desktop, show its choice. */
    setTarget: (next: Target) => {
      target = next
      if (next.isMobile) seen = choiceOfStores(appUiStore, rightSidebarStore)
      else quietly(() => show(visitRightSidebar(next.machineId, next.agentId)))
    },
    /** A change that is not the user's; then the agent's tab shows. */
    quietly: (change: () => void) =>
      quietly(() => {
        change()
        if (!target.isMobile) show(choice(), { withOpen: false })
      }),
    /** Keep the stores as a choice of the user, when they changed. */
    record: () => {
      if (quiet > 0) return
      const next = choiceOfStores(appUiStore, rightSidebarStore)
      if (seen && sameChoice(seen, next)) return
      seen = next
      rememberRightSidebarChoice(
        target.machineId,
        target.isMobile ? undefined : target.agentId,
        next
      )
    },
  }
}

/**
 * Returns `quietly`: a change of the stores that is not a choice of the
 * user (the file tabs of another project come back). After it, the agent's
 * tab shows again.
 */
export function useRightSidebarAgentState({
  machineId,
  agentId,
  isMobile,
  appUiStore,
  rightSidebarStore,
}: {
  machineId: string
  /** The agent of the route; undefined for a draft. */
  agentId: string | undefined
  isMobile: boolean
  appUiStore: SmithStore<OpenState>
  rightSidebarStore: SmithStore<AppShellRightSidebarState>
}) {
  const [memory] = React.useState(() =>
    createMemory(appUiStore, rightSidebarStore, {
      agentId,
      isMobile,
      machineId,
    })
  )

  React.useLayoutEffect(() => {
    memory.setTarget({ agentId, isMobile, machineId })
  }, [agentId, isMobile, machineId, memory])

  // Record even a file opened immediately after the first layout.
  React.useLayoutEffect(() => {
    const appUi = appUiStore.subscribe(memory.record)
    const sidebar = rightSidebarStore.subscribe(memory.record)
    return () => {
      appUi.unsubscribe()
      sidebar.unsubscribe()
    }
  }, [appUiStore, memory, rightSidebarStore])

  return memory.quietly
}
