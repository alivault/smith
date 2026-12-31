import { useAgentExtensions } from "@/features/smith/agent/agent-extensions"
import { useChatAnswer } from "@/features/smith/agent/chat-answer"
import { openQuestionOf } from "@/features/smith/agent/subagent-question"
import { waitingCardKey } from "@/features/smith/agent/waiting-cards"
import { useMachineFeature } from "@/features/smith/machine-store"
import { useToolRenderContext } from "@/features/smith/tool-renderers/registry"

export function useOpenQuestion() {
  const { viewerContextId, agentId } = useToolRenderContext()
  const available = useMachineFeature("queue-answer")
  const question = openQuestionOf(
    useAgentExtensions(viewerContextId, agentId).data
  )
  const cardKey = question
    ? waitingCardKey(viewerContextId, agentId, question.id)
    : undefined
  const answered = useChatAnswer(cardKey) !== undefined
  if (!available || !question || !cardKey || answered) return undefined
  return { id: question.id, cardKey }
}
