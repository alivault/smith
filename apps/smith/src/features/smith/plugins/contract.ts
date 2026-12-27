import type * as React from "react"

import type { AgentExtensionState } from "@/features/smith/agent/agent-extensions"
import type {
  RightSidebarPluginTabId,
  RightSidebarProps,
} from "@/features/smith/right-sidebar-types"
import type { ToolRenderer } from "@/features/smith/tool-renderers/registry"

export type RightSidebarPluginProps = Pick<
  RightSidebarProps,
  "active" | "agentId" | "cwd" | "draftModel" | "onOpenFile" | "viewerContextId"
>

export type RightSidebarPluginTab = {
  id: RightSidebarPluginTabId
  title: string
  icon: React.ReactNode
  /** The server feature that must exist. Defaults to the plugin id. */
  feature?: string
  requiresAgent?: boolean
  /** Also shows for a new agent before its first prompt, when a folder is known. */
  preview?: boolean
  /** A short indicator while the agent has live work in this tab. */
  indicator?(state: AgentExtensionState): string | undefined
  Component: React.ComponentType<RightSidebarPluginProps>
}

export type SmithWebPluginContributions = {
  toolRenderer(name: string, renderer: ToolRenderer): void
  rightSidebarTab(tab: RightSidebarPluginTab): void
}

export type SmithWebPlugin = {
  id: string
  contribute(contributions: SmithWebPluginContributions): void
}
