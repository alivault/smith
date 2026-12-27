import type * as React from "react"

import type { AgentSection } from "@/features/smith/agent/agent-panel"
import type {
  RightSidebarPluginTabId,
  RightSidebarProps,
} from "@/features/smith/right-sidebar-types"
import type { ToolRenderer } from "@/features/smith/tool-renderers/registry"

export type RightSidebarPluginProps = Pick<
  RightSidebarProps,
  "active" | "agentId" | "cwd" | "viewerContextId"
>

export type RightSidebarPluginTab = {
  id: RightSidebarPluginTabId
  title: string
  icon: React.ReactNode
  /** The server feature that must exist. Defaults to the plugin id. */
  feature?: string
  requiresAgent?: boolean
  Component: React.ComponentType<RightSidebarPluginProps>
}

export type SmithWebPluginContributions = {
  toolRenderer(name: string, renderer: ToolRenderer): void
  agentSection(section: AgentSection): void
  rightSidebarTab(tab: RightSidebarPluginTab): void
}

export type SmithWebPlugin = {
  id: string
  contribute(contributions: SmithWebPluginContributions): void
}
