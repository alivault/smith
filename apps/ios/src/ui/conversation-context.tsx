import { createContext, useContext } from "react"

import type { AgentApi } from "@/lib/agent-api"
import type { AssistantItem, UserItem } from "@/lib/types"

export type ConversationContextValue = {
  api: AgentApi
  hideThinking: boolean
  onOpenImage: (uri: string) => void
  onUserMessageLongPress: (item: UserItem) => void
  onAssistantLongPress: (item: AssistantItem) => void
}

export const ConversationContext = createContext<
  ConversationContextValue | undefined
>(undefined)

export function useConversationContext() {
  const value = useContext(ConversationContext)
  if (!value) throw new Error("No ConversationContext")
  return value
}
