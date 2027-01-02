import * as React from "react"

import type { ToolBlock } from "@/lib/smith"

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
  fallback?: React.ReactNode
}

const renderers = new Map<string, ToolRenderer>()

export function registerToolRenderer(name: string, renderer: ToolRenderer) {
  renderers.set(name, renderer)
}

export function toolRenderer(name: string | undefined) {
  return name ? renderers.get(name) : undefined
}

export function toolStandsOut(block: ToolBlock) {
  const renderer = toolRenderer(block.name)
  return Boolean(renderer?.Card && (renderer.standsOut?.(block) ?? true))
}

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
