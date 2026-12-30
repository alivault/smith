import type { Question } from "@/features/smith/agent/ask"
import type { ToolBlock } from "@/lib/smith"

const KINDS = new Set(["choice", "multi", "text", "form", "confirm"])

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

export function noticeShowsQuestion(text: string, question: Question) {
  const start = question.prompt.trim().slice(0, 200)
  return start !== "" && text.includes(start)
}
