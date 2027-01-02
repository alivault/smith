import type { Context } from "@earendil-works/chord/context"
import {
  defineDoc,
  type ConversationId,
  type Harness,
  type ToolExecutionApi,
} from "@earendil-works/pi-durable"

import { json } from "./toolkit.ts"

export type QuestionOption = {
  label: string
  description?: string
  image?: string
}

export type QuestionImageFile = {
  path: string
  url: string
  width?: number
  height?: number
}

export type QuestionField = {
  name: string
  label?: string
  type?: "text" | "textarea" | "number" | "boolean" | "select"
  options?: string[]
  required?: boolean
  placeholder?: string
}

export type QuestionAnswer = {
  value: string | string[] | Record<string, string>
  text: string
  at: number
  via: "ui" | "chat" | "agent"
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
  images?: string[]
  imageFiles?: Record<string, QuestionImageFile>
  browser?: boolean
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

export async function askedAlready(api: ToolExecutionApi, context: Context) {
  return api.commit(async (tx) => {
    const state = (await tx.doc(
      QuestionsDoc,
      api.conversationId
    )) as unknown as QuestionsState
    return Boolean(state.items[api.callId])
  }, context)
}

export async function askAndWait(
  api: ToolExecutionApi,
  context: Context,
  input: Omit<Question, "id" | "createdAt" | "answer" | "cancelled">
) {
  const id = api.callId
  const imageFiles = await api.commit(async (tx) => {
    const draft = (await tx.doc(
      QuestionsDoc,
      api.conversationId
    )) as unknown as QuestionsState
    const asked = draft.items[id]
    if (asked) return asked.imageFiles && json(asked.imageFiles)
    draft.items[id] = json({ ...input, id, createdAt: Date.now() }) as Question
    const closed = Object.values(draft.items)
      .filter((question) => question.answer || question.cancelled)
      .sort((left, right) => left.createdAt - right.createdAt)
    for (const old of closed.slice(
      0,
      Math.max(0, Object.keys(draft.items).length - MAX_KEPT)
    ))
      delete draft.items[old.id]
    return input.imageFiles
  }, context)
  await api.details(
    json({
      questionId: id,
      status: "waiting",
      ...(imageFiles ? { imageFiles } : {}),
    }),
    context
  )
  return waitForAnswer(api, id, context)
}
