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
