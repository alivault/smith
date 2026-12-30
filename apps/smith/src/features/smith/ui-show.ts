export type UiShowEvent = {
  type: "ui_show"
  id: string
  machineId: string
  project?: string
  agentId?: string
}

export type UiShowPlan = {
  navigate?: { machineId: string; agentId: string }
  newAgent?: { machineId: string; project: string }
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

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

export function firstUiShow(id: string) {
  if (seen.includes(id)) return false
  seen.push(id)
  if (seen.length > 50) seen.shift()
  return true
}
