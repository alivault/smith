/**
 * Questions to the user: their durable document and the wait/answer helpers.
 *
 * The ask tool, the agents that watch open questions, and Browser's user-tab
 * handoff share these. Plugins reach them through `plugins/toolkit.ts`.
 */
import type { Context } from "@earendil-works/chord/context"
import {
  defineDoc,
  type ConversationId,
  type Harness,
  type ToolExecutionApi,
} from "@earendil-works/pi-durable"

import { json } from "./toolkit.ts"

export type QuestionOption = { label: string; description?: string }

export type QuestionField = {
  name: string
  label?: string
  type?: "text" | "textarea" | "number" | "boolean" | "select"
  options?: string[]
  required?: boolean
  placeholder?: string
}

export type QuestionAnswer = {
  /** A string, the chosen labels, or form values by field name. */
  value: string | string[] | Record<string, string>
  /** The answer as text, for the model. */
  text: string
  at: number
  /** `agent`: another agent sent a message (`agents send`) that answers it. */
  via: "ui" | "chat" | "agent"
  /** Images that the user pasted into the answer. */
  images?: Array<{ type: "image"; mimeType: string; data: string }>
}

export type Question = {
  id: string
  prompt: string
  kind: "choice" | "multi" | "text" | "form" | "confirm"
  options?: QuestionOption[]
  fields?: QuestionField[]
  allowOther?: boolean
  placeholder?: string
  /** A browser handoff: the user uses the agent's browser, then answers. */
  browser?: boolean
  /** A request for a tab of the user's Chrome (`browser` use_user_tab). */
  userTab?: boolean
  createdAt: number
  answer?: QuestionAnswer
  cancelled?: boolean
}

export type QuestionsState = { items: Record<string, Question> }

export const QuestionsDoc = defineDoc<QuestionsState>({
  kind: "smith.questions",
  checkpointWhen: () => false,
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ items: {} }),
})

const MAX_KEPT = 40

export function pendingQuestions(state: QuestionsState | undefined | null) {
  return Object.values(state?.items ?? {})
    .filter((question) => !question.answer && !question.cancelled)
    .sort((left, right) => left.createdAt - right.createdAt)
}

function answerText(question: Question, value: QuestionAnswer["value"]) {
  if (typeof value === "string") return value
  if (Array.isArray(value))
    return value.length > 0 ? value.join(", ") : "(nothing selected)"
  return (question.fields ?? Object.keys(value).map((name) => ({ name })))
    .map((field) => `${field.name}: ${value[field.name] ?? ""}`)
    .join("\n")
}

/** Answer a question in a document that is already being changed. */
export function answerQuestionIn(
  state: QuestionsState,
  questionId: string | undefined,
  value: QuestionAnswer["value"],
  via: QuestionAnswer["via"],
  images: NonNullable<QuestionAnswer["images"]> = []
) {
  const question = questionId
    ? state.items[questionId]
    : pendingQuestions(state)[0]
  if (!question || question.answer || question.cancelled) return false
  question.answer = json({
    value,
    text: answerText(question, value),
    at: Date.now(),
    via,
    ...(images.length > 0 ? { images } : {}),
  })
  return true
}

/**
 * Answer a question. Returns false when it does not exist or is closed.
 * With no `questionId`, answer the oldest open question.
 */
export async function answerQuestion(
  harness: Pick<Harness, "commit">,
  conversationId: ConversationId,
  questionId: string | undefined,
  value: QuestionAnswer["value"],
  via: QuestionAnswer["via"],
  context: Context,
  images: NonNullable<QuestionAnswer["images"]> = []
) {
  return harness.commit(async (tx) => {
    const draft = (await tx.doc(
      QuestionsDoc,
      conversationId
    )) as unknown as QuestionsState
    return answerQuestionIn(draft, questionId, value, via, images)
  }, context)
}

/**
 * Close the open questions, for an abort. With `ids`, close only those
 * questions, for example the question of a tool call that ended.
 */
export async function cancelQuestions(
  harness: Pick<Harness, "commit">,
  conversationId: ConversationId,
  context: Context,
  ids?: readonly string[]
) {
  await harness.commit(async (tx) => {
    const draft = (await tx.doc(
      QuestionsDoc,
      conversationId
    )) as unknown as QuestionsState
    for (const question of pendingQuestions(draft))
      if (!ids || ids.includes(question.id)) question.cancelled = true
  }, context)
}

function waitForAnswer(
  api: ToolExecutionApi,
  questionId: string,
  context: Context
): Promise<Question> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (question: Question | undefined, error?: unknown) => {
      if (settled) return
      settled = true
      context.abortSignal?.removeEventListener("abort", onAbort)
      void watch?.stop()
      if (question) resolve(question)
      else reject(error ?? new Error("The question was closed"))
    }
    const onAbort = () =>
      finish(undefined, context.abortSignal?.reason ?? new Error("Aborted"))
    const check = (state: Readonly<QuestionsState> | null | undefined) => {
      const question = state?.items[questionId]
      if (question?.answer || question?.cancelled) finish(json(question))
    }
    let watch:
      | Awaited<ReturnType<typeof api.watchDoc<QuestionsState>>>
      | undefined
    context.abortSignal?.addEventListener("abort", onAbort, { once: true })
    void api
      .watchDoc(QuestionsDoc, api.conversationId, context)
      .then((handle) => {
        watch = handle
        if (!handle) {
          finish(undefined, new Error("The question document is missing"))
          return
        }
        if (settled) {
          void handle.stop()
          return
        }
        check(handle.value)
        handle.start(async (call) => {
          if (call.kind === "value") check(call.value)
        })
      })
      .catch((error: unknown) => finish(undefined, error))
  })
}

/**
 * Ask a question, keyed by the tool call ID, and wait for its answer. A
 * rerun after a restart finds the same question.
 */
export async function askAndWait(
  api: ToolExecutionApi,
  context: Context,
  input: Omit<Question, "id" | "createdAt" | "answer" | "cancelled">
) {
  const id = api.callId
  await api.commit(async (tx) => {
    const draft = (await tx.doc(
      QuestionsDoc,
      api.conversationId
    )) as unknown as QuestionsState
    if (draft.items[id]) return
    draft.items[id] = json({ ...input, id, createdAt: Date.now() }) as Question
    const closed = Object.values(draft.items)
      .filter((question) => question.answer || question.cancelled)
      .sort((left, right) => left.createdAt - right.createdAt)
    for (const old of closed.slice(
      0,
      Math.max(0, Object.keys(draft.items).length - MAX_KEPT)
    ))
      delete draft.items[old.id]
  }, context)
  await api.details({ questionId: id, status: "waiting" }, context)
  return waitForAnswer(api, id, context)
}
