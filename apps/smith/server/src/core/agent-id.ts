import type { ConversationId } from "@earendil-works/pi-durable"

export function agentIdOf(conversationId: ConversationId) {
  return `s${conversationId}`
}

export function conversationOf(agentId: string): ConversationId {
  return Number(
    agentId.startsWith("s") ? agentId.slice(1) : agentId
  ) as unknown as ConversationId
}
