import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"

import {
  agentExtensionsQueryKey,
  useAgentExtensions,
} from "@/features/smith/agent/agent-extensions"
import { QuestionCardView } from "@/features/smith/agent/ask"
import type { Subagent } from "@/features/smith/plugins/subagents"
import {
  noticeShowsQuestion,
  openQuestionOf,
  waitingQuestionBlock,
} from "@/features/smith/agent/subagent-question"
import {
  ToolRenderContext,
  useToolRenderContext,
} from "@/features/smith/tool-renderers/registry"

/**
 * The open `ask_user` question of a subagent, in the parent's chat: the
 * card of the subagent's own chat, which answers the subagent. Draw it only
 * while the subagent waits for the user, so that it reads the subagent's
 * state only then. `prompt`: draw it only for a question with this prompt.
 */
export function SubagentQuestion({
  subagentId,
  title,
  prompt,
}: {
  subagentId: string
  title: string
  prompt?: string
}) {
  const context = useToolRenderContext()
  const { viewerContextId } = context
  const queryClient = useQueryClient()
  const query = useAgentExtensions(viewerContextId, subagentId)
  // A cached state can have an older question: read it again each time the
  // subagent starts to wait.
  React.useEffect(() => {
    void queryClient.invalidateQueries({
      queryKey: agentExtensionsQueryKey(viewerContextId, subagentId),
    })
  }, [queryClient, viewerContextId, subagentId])
  const subagentContext = React.useMemo(
    () => ({ ...context, agentId: subagentId }),
    [context, subagentId]
  )
  const question = openQuestionOf(query.data)
  if (!question) return null
  if (prompt !== undefined && !noticeShowsQuestion(prompt, question))
    return null
  return (
    <ToolRenderContext.Provider value={subagentContext}>
      <div className="mt-2" data-subagent-question={subagentId}>
        <QuestionCardView
          key={question.id}
          block={waitingQuestionBlock(question)}
          question={question}
          title={`${title} waits for your answer`}
        />
      </div>
    </ToolRenderContext.Provider>
  )
}

/**
 * The question card under the report of a subagent's question, while the
 * subagent still waits for that question. It reads the subagents of the
 * shown agent, which the subagent cards read too.
 */
export function NoticeQuestion({
  agentId,
  body,
  title,
}: {
  agentId: string
  body: string
  title: string
}) {
  const { viewerContextId, agentId: parentId } = useToolRenderContext()
  const query = useAgentExtensions(viewerContextId, parentId)
  const subagent = (query.data?.subagents as Array<Subagent> | undefined)?.find(
    (item) => item.id === agentId
  )
  if (!subagent?.needsInput) return null
  return (
    <SubagentQuestion
      subagentId={agentId}
      title={subagent.title || title}
      prompt={body}
    />
  )
}
