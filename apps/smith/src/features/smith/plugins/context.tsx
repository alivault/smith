/**
 * The Context tab: what fills the context of the agent, how it grew, and its
 * compactions. The view is in `context-view.tsx`, which loads with the tab.
 */
import { GaugeIcon } from "lucide-react"

import type { SmithWebPlugin } from "@/features/smith/plugins/contract"
import { preloadableLazy } from "@/lib/preloadable-lazy"

const view = preloadableLazy(
  async () => (await import("@/features/smith/plugins/context-view")).ContextTab
)

export const contextWebPlugin: SmithWebPlugin = {
  id: "context",
  contribute(contributions) {
    contributions.rightSidebarTab({
      id: "plugin:context",
      title: "Context",
      keywords: ["tokens", "compaction", "usage"],
      icon: <GaugeIcon />,
      feature: "agent-context",
      requiresAgent: true,
      onDemand: true,
      preload: view.preload,
      Component: view.Component,
    })
  },
}
