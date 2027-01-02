import type * as React from "react"

import type { AgentExtensionState } from "@/features/smith/agent/agent-extensions"
import type { ComposerDiffLineComment } from "@/features/smith/app-shell-composer-state"
import type {
  RightSidebarPluginTabId,
  RightSidebarProps,
  SidebarDocument,
} from "@/features/smith/right-sidebar-types"
import type { TabIndicator } from "@/features/smith/pane-tab"
import type { ToolRenderer } from "@/features/smith/tool-renderers/registry"

type LineCommentProps = {
  diffLineComments: Array<ComposerDiffLineComment>
  onAddDiffLineComment: (
    comment: Omit<ComposerDiffLineComment, "cwd" | "id">
  ) => void
}

export type RightSidebarPluginProps = Pick<
  RightSidebarProps,
  "active" | "agentId" | "draftModel" | "viewerContextId"
> &
  LineCommentProps & {
    cwd: string
    onOpenFile: NonNullable<RightSidebarProps["onOpenFile"]>
    onOpenDocument: (document: SidebarDocument) => void
  }

type RequiredFeature = {
  feature?: string
  featureMarker?: string
}

export type RightSidebarPluginTab = RequiredFeature & {
  id: RightSidebarPluginTabId
  title: string
  keywords?: Array<string>
  icon: React.ReactNode
  requiresAgent?: boolean
  preview?: boolean
  onDemand?: boolean
  leading?: boolean
  fixedOnPhone?: boolean
  forProject?: boolean
  indicator?(state: AgentExtensionState): TabIndicator | undefined
  Extra?: React.ComponentType<{ cwd: string; viewerContextId: string }>
  preload?(): Promise<unknown>
  Component: React.ComponentType<RightSidebarPluginProps>
}

export type RightSidebarDocumentKind = RequiredFeature & {
  kind: string
  icon(document: SidebarDocument): React.ReactNode
  Component: React.ComponentType<
    LineCommentProps & {
      active: boolean
      cwd: string
      document: SidebarDocument
      viewerContextId: string
    }
  >
}

export type SmithWebPluginContributions = {
  toolRenderer(name: string, renderer: ToolRenderer): void
  rightSidebarTab(tab: RightSidebarPluginTab): void
  rightSidebarDocument(kind: RightSidebarDocumentKind): void
}

export type SmithWebPlugin = {
  id: string
  contribute(contributions: SmithWebPluginContributions): void
}
