import type { Question } from "@/features/smith/agent/ask"
import type { ToolBlock } from "@/lib/smith"

const KINDS = new Set(["choice", "multi", "text", "form", "confirm"])

/**
 * The oldest open `ask_user` question in the Agent panel state of an agent
 * (its `questions` provider), or undefined.
 */
export function openQuestionOf(
  state: Record<string, unknown> | undefined
): Question | undefined {
  const questions = state?.questions
  if (!Array.isArray(questions)) return undefined
  for (const item of questions as Array<unknown>) {
    if (!item || typeof item !== "object") continue
    const question = item as Partial<Question>
    if (
      typeof question.id === "string" &&
      typeof question.prompt === "string" &&
      typeof question.kind === "string" &&
      KINDS.has(question.kind)
    )
      return question as Question
  }
  return undefined
}

/**
 * A tool block of an `ask_user` call that waits, for the question card of
 * a subagent's question in the parent's chat.
 */
export function waitingQuestionBlock(question: Question): ToolBlock {
  return {
    type: "tool",
    callId: question.id,
    name: "ask_user",
    args: {},
    output: "",
    details: { questionId: question.id, status: "waiting" },
    isError: false,
    running: true,
  }
}

/**
 * Whether the text of a question report has this question: the report
 * shows the start of the prompt.
 */
export function noticeShowsQuestion(text: string, question: Question) {
  const start = question.prompt.trim().slice(0, 200)
  return start !== "" && text.includes(start)
}
