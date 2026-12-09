/**
 * `ui_show`: an agent (the `sidebar` tool) or the shell (`smith open`)
 * asks the open pages to show an agent or a project. The hub sends the
 * event on its window stream (`/api/machines/events`, see
 * `machine-store.ts`), so every open page follows it, whichever machine it
 * shows.
 *
 * - With `agentId`: the page goes to that agent on its machine.
 * - With only `project`: the page stays, and the sidebar opens the
 *   project's section: it expands it, scrolls it into view, and highlights
 *   it for a moment (`ui-show-follower.tsx`).
 */

export type UiShowEvent = {
  type: "ui_show"
  id: string
  machineId: string
  project?: string
  agentId?: string
}

export type UiShowPlan = {
  /** Go to this agent (the route changes). */
  navigate?: { machineId: string; agentId: string }
  /** Open, scroll to, and (with `highlight`) highlight this project. */
  reveal?: { machineId: string; project: string; highlight: boolean }
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

/** A `ui_show` event from the stream, or undefined for anything else. */
export function parseUiShowEvent(data: unknown): UiShowEvent | undefined {
  if (!data || typeof data !== "object") return undefined
  const record = data as Record<string, unknown>
  if (record.type !== "ui_show") return undefined
  const id = text(record.id)
  const machineId = text(record.machineId)
  const project = text(record.project)
  const agentId = text(record.agentId)
  if (!id || !machineId || (!project && !agentId)) return undefined
  return {
    type: "ui_show",
    id,
    machineId,
    ...(project ? { project } : {}),
    ...(agentId ? { agentId } : {}),
  }
}

/** What the page does for an event, given what it shows now. */
export function uiShowPlan(
  event: UiShowEvent,
  shown: { machineId: string; agentId?: string }
): UiShowPlan {
  const plan: UiShowPlan = {}
  if (
    event.agentId &&
    !(shown.machineId === event.machineId && shown.agentId === event.agentId)
  )
    plan.navigate = { machineId: event.machineId, agentId: event.agentId }
  if (event.project)
    plan.reveal = {
      machineId: event.machineId,
      project: event.project,
      // The agent's row is the point; its project only opens.
      highlight: !event.agentId,
    }
  return plan
}

const seen: Array<string> = []

/** True the first time for an event ID: a page follows each call once. */
export function firstUiShow(id: string) {
  if (seen.includes(id)) return false
  seen.push(id)
  if (seen.length > 50) seen.shift()
  return true
}
