import type * as React from "react"

import type { AgentExtensionState } from "@/features/smith/agent/agent-extensions"
import type { ComposerDiffLineComment } from "@/features/smith/app-shell-composer-state"
import type {
  RightSidebarPluginTabId,
  RightSidebarProps,
  SidebarDocument,
} from "@/features/smith/right-sidebar-types"
import type { ToolRenderer } from "@/features/smith/tool-renderers/registry"

/** The comments on lines of a diff, which go to the agent with the prompt. */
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
    /** Open a file. Its tab stays (`pin`) unless the options say otherwise. */
    onOpenFile: NonNullable<RightSidebarProps["onOpenFile"]>
    /** Open a document of a kind that a plugin contributes. */
    onOpenDocument: (document: SidebarDocument) => void
    /** Open a tab of the plugin, next to this one. */
    onOpenTab: (tab: RightSidebarPluginTabId) => void
    /** The open tabs that have `onRequest`. */
    openedTabs: ReadonlyArray<RightSidebarPluginTabId>
  }

/** What the server must have for a view of a plugin. */
type RequiredFeature = {
  /** The server feature that must exist. Defaults to the plugin id. */
  feature?: string
  /**
   * For a view that Smith had before it was a plugin: the feature that each
   * server with the plugin names, also while the plugin is off. The view
   * also shows on an older server, which does not name it.
   */
  featureMarker?: string
}

export type RightSidebarPluginTab = RequiredFeature & {
  id: RightSidebarPluginTabId
  title: string
  icon: React.ReactNode
  requiresAgent?: boolean
  /** Also shows for a new agent before its first prompt, when a folder is known. */
  preview?: boolean
  /** A new tab goes before Smith's own tools, not after them. */
  leading?: boolean
  /**
   * The tab opens only when the user asks for it. Other plugin tabs are open
   * until the user closes them.
   */
  onRequest?: boolean
  /** The tab row of the phone always has it, next to the conversation. */
  fixedOnPhone?: boolean
  /** A short indicator while the agent has live work in this tab. */
  indicator?(state: AgentExtensionState): string | undefined
  /** A live value after the title, for example a count. */
  Extra?: React.ComponentType<{ cwd: string; viewerContextId: string }>
  /**
   * Load the code of a lazy `Component`. The sidebar waits for it before it
   * shows for the first time, so the tab does not show a second spinner.
   */
  preload?(): Promise<unknown>
  Component: React.ComponentType<RightSidebarPluginProps>
}

/**
 * A kind of document tab. A document is a tab of the agent's folder, as a
 * file is; its data comes back from storage, so the views must accept any
 * JSON object.
 */
export type RightSidebarDocumentKind = RequiredFeature & {
  /** The `kind` of its documents. Stored name: do not change. */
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

/**
 * A place in the rows of the Projects page (`projects-page.tsx`), with the
 * facts that a plugin knows about the projects of a machine. The page keeps the facts and
 * says when to load them; the plugin asks its own server part.
 */
export type ProjectsColumn<Facts = unknown> = {
  /** The machines that have the data. */
  feature: string
  load(request: ProjectsColumnRequest): Promise<ProjectsColumnAnswer<Facts>>
  /**
   * Some words, and nothing when nothing needs a look. `openTab` shows a tab
   * of the latest agent.
   */
  Cell(
    this: void,
    props: {
      facts: Facts
      openTab?: (tab: RightSidebarPluginTabId) => void
    }
  ): React.ReactNode
  /** For the open row and the search, for example the branch. */
  details(facts: Facts): Array<string>
  /** The tab in the menu of a project whose facts say yes. */
  tab?: {
    id: RightSidebarPluginTabId
    title: string
    shows(facts: Facts): boolean
  }
}

export type ProjectsColumnRequest = {
  machineId: string
  viewerContextId: string
  projects: ReadonlyArray<string>
  /** After a git event: do not use an answer from before it. */
  fresh: boolean
  signal?: AbortSignal
}

export type ProjectsColumnAnswer<Facts = unknown> = {
  facts: Record<string, Facts>
  /** These take longer: the page asks for them again soon. */
  pending: Array<string>
}

export type SmithWebPluginContributions = {
  /** The code loads with the Projects page. */
  projectsColumn(load: () => Promise<ProjectsColumn>): void
  toolRenderer(name: string, renderer: ToolRenderer): void
  rightSidebarTab(tab: RightSidebarPluginTab): void
  rightSidebarDocument(kind: RightSidebarDocumentKind): void
}

export type SmithWebPlugin = {
  id: string
  contribute(contributions: SmithWebPluginContributions): void
}
