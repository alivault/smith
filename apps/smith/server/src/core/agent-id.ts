import type { ConversationId } from "@earendil-works/pi-durable"

/** Public agent IDs are `s<conversation id>`; see `core/agents.ts`. */
export function agentIdOf(conversationId: ConversationId) {
  return `s${conversationId}`
}

export function conversationOf(agentId: string): ConversationId {
  return Number(
    agentId.startsWith("s") ? agentId.slice(1) : agentId
  ) as unknown as ConversationId
}
