/**
 * `ui_show`: an agent (the `sidebar` tool) or the shell (`smith open`)
 * asks the open pages to show an agent or a project. The hub sends the
 * event on its window stream (`/api/machines/events`, see
 * `machine-store.ts`), so every open page follows it, whichever machine it
 * shows.
 *
 * - With `agentId`: the page goes to that agent on its machine.
 * - With only `project`: the page shows a new agent in the project
 *   (`ui-show-follower.tsx`).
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
  /** Start a new agent in this project. */
  newAgent?: { machineId: string; project: string }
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
  if (event.project && !event.agentId)
    plan.newAgent = { machineId: event.machineId, project: event.project }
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
