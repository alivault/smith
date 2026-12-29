import * as React from "react"

import type { ToolBlock } from "@/lib/smith"

/**
 * Renderers for tool results, by tool name.
 *
 * - `Card` replaces the whole tool card. It is always open, for tools whose
 *   result the user must see or act on (questions, diagrams, subagents).
 * - `standsOut` tells for which calls the `Card` is such a result, when it
 *   gives its `fallback` for the others. The other calls roll by in the one
 *   line of the steps while the agent works.
 * - `Body` replaces only the body of the collapsible tool card.
 * - `summary` replaces the one-line summary in the card header.
 * - `Summary` draws the summary in the card header, in place of the text of
 *   `summary`, for a summary with links or live parts.
 * - `label` replaces the tool name in the card header.
 * - `showImages` shows the images of the result below the card header, also
 *   when the card is closed, as for tools without a renderer. Without it, the
 *   renderer shows the images itself.
 */
export type ToolRenderer = {
  Card?: React.ComponentType<ToolRendererProps>
  standsOut?: (block: ToolBlock) => boolean
  Body?: React.ComponentType<ToolRendererProps>
  summary?: (block: ToolBlock) => string | undefined
  Summary?: React.ComponentType<ToolRendererProps>
  label?: (block: ToolBlock) => string | undefined
  showImages?: boolean
}

export type ToolRendererProps = {
  block: ToolBlock
  /** The default tool card, for a `Card` that draws only some calls. */
  fallback?: React.ReactNode
}

const renderers = new Map<string, ToolRenderer>()

export function registerToolRenderer(name: string, renderer: ToolRenderer) {
  renderers.set(name, renderer)
}

export function toolRenderer(name: string | undefined) {
  return name ? renderers.get(name) : undefined
}

/** Whether a call shows on its own, not as one of the agent's steps. */
export function toolStandsOut(block: ToolBlock) {
  const renderer = toolRenderer(block.name)
  return Boolean(renderer?.Card && (renderer.standsOut?.(block) ?? true))
}

/** The agent that a conversation view shows, for tool renderers that call the server. */
export type ToolRenderContextValue = {
  viewerContextId: string
  agentId?: string
  cwd?: string
}

export const ToolRenderContext = React.createContext<ToolRenderContextValue>({
  viewerContextId: "",
})

export function useToolRenderContext() {
  return React.useContext(ToolRenderContext)
}

/** Tool arguments as an object, also when they arrive as JSON text. */
export function toolArgs(block: ToolBlock): Record<string, unknown> {
  const args = block.args
  if (args && typeof args === "object") return args as Record<string, unknown>
  if (typeof args === "string") {
    try {
      const parsed = JSON.parse(args) as unknown
      if (parsed && typeof parsed === "object")
        return parsed as Record<string, unknown>
    } catch {
      return {}
    }
  }
  return {}
}

export function toolDetails<T>(block: ToolBlock): Partial<T> {
  return block.details && typeof block.details === "object"
    ? (block.details as Partial<T>)
    : {}
}
