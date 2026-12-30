/**
 * The `ask` extension: `ask_user` asks the user a structured question and
 * waits for the answer.
 *
 * The question is a conversation document, so it survives a restart: the tool
 * is replay-safe, and a rerun finds the same question (keyed by the call ID)
 * and waits again, or returns at once when the answer came in meanwhile. The
 * web client answers through `answerQuestion()`. A chat message that the user
 * sends while a question is open also answers it, and so does a message from
 * another agent (`agents send`, see `Agents.prompt`).
 *
 * The agent decides when to use `ask_user`. The system prompt recommends it,
 * but Smith does not check final answers for plain-text questions.
 */
import type { JsonValue } from "@earendil-works/chord/json"
import Type from "typebox"
import { defineExtension, defineTool } from "@earendil-works/pi-durable"

import { registerAgentFeature } from "../core/agent-features.ts"
import {
  answerQuestion,
  askAndWait,
  askedAlready,
  cancelQuestions,
  pendingQuestions,
  QuestionsDoc,
  type Question,
  type QuestionAnswer,
  type QuestionsState,
} from "../core/questions.ts"
import { StringEnum } from "../core/schema.ts"
import { agentIdOf, type HostBridge } from "./host.ts"
import { cwdOf, errorResult, json, registerState, textResult } from "./util.ts"

export {
  answerQuestion,
  askAndWait,
  cancelQuestions,
  pendingQuestions,
  QuestionsDoc,
} from "../core/questions.ts"
export type {
  Question,
  QuestionAnswer,
  QuestionField,
  QuestionOption,
  QuestionsState,
} from "../core/questions.ts"

const optionSchema = Type.Union([
  Type.String(),
  Type.Object({
    label: Type.String(),
    description: Type.Optional(Type.String()),
    image: Type.Optional(
      Type.String({
        description:
          "Path of an image file (png, jpg, gif, webp, avif, svg) of this option",
      })
    ),
  }),
])

const fieldSchema = Type.Object({
  name: Type.String(),
  label: Type.Optional(Type.String()),
  type: Type.Optional(
    StringEnum(["text", "textarea", "number", "boolean", "select"])
  ),
  options: Type.Optional(Type.Array(Type.String())),
  required: Type.Optional(Type.Boolean()),
  placeholder: Type.Optional(Type.String()),
})

const createAskTool = (host?: HostBridge) =>
  defineTool({
    name: "ask_user",
    description: [
      "Ask the user a question and wait for the answer, also for hours and across restarts.",
      "Use it for every question to the user, also the offer at the end of a report ('Should I fix X?'): a question in plain text gives the user no buttons. Write the report first, then call ask_user last. Do not ask what you can find yourself.",
      "Kinds: choice (one option), multi (several options), confirm (yes or no), text, form (fields).",
      "To let the user choose between versions of something visual (mockups, screenshots, icons), give each option an image: the user sees them side by side, can enlarge each one, and chooses. Put one version in each image. For one image about the whole question, use images.",
    ].join(" "),
    parameters: Type.Object({
      question: Type.String({ description: "The question, in markdown" }),
      kind: Type.Optional(
        StringEnum(["choice", "multi", "text", "form", "confirm"])
      ),
      options: Type.Optional(Type.Array(optionSchema)),
      allow_other: Type.Optional(
        Type.Boolean({
          description: "The user can also type another answer",
        })
      ),
      images: Type.Optional(
        Type.Array(Type.String(), {
          description: "Paths of image files to show with the question",
        })
      ),
      fields: Type.Optional(Type.Array(fieldSchema)),
      placeholder: Type.Optional(Type.String()),
    }),
    replay: "safe",
    async execute(args, api, context) {
      const options = (args.options ?? []).map((option) =>
        typeof option === "string" ? { label: option } : option
      )
      const kind =
        args.kind ??
        (args.fields?.length ? "form" : options.length > 0 ? "choice" : "text")
      const images = args.images ?? []
      const paths = [
        ...images,
        ...options.flatMap(({ image }) => (image ? [image] : [])),
      ]
      let imageFiles: Question["imageFiles"]
      // A rerun after a restart has its copies: the files can be gone now.
      if (paths.length > 0 && !(await askedAlready(api, context))) {
        const store = (await host?.ready(context.abortSignal))?.questionImages
        try {
          if (!store) throw new Error("This server cannot show images")
          imageFiles = await store.keep(await cwdOf(api, context), paths)
        } catch (error) {
          return errorResult(
            `${error instanceof Error ? error.message : String(error)}. The user did not see the question.`
          )
        }
      }
      const question = await askAndWait(api, context, {
        prompt: args.question,
        kind,
        ...(options.length > 0 ? { options } : {}),
        ...(args.fields?.length ? { fields: args.fields } : {}),
        ...(args.allow_other ? { allowOther: true } : {}),
        ...(args.placeholder ? { placeholder: args.placeholder } : {}),
        ...(images.length > 0 ? { images } : {}),
        ...(imageFiles ? { imageFiles } : {}),
      })
      const id = question.id
      const shown: Record<string, JsonValue> = question.imageFiles
        ? { imageFiles: question.imageFiles as unknown as JsonValue }
        : {}
      if (question.cancelled || !question.answer) {
        return textResult("The user closed the question without an answer.", {
          isError: true,
          details: json({ questionId: id, status: "cancelled", ...shown }),
        })
      }
      const { images: pasted = [], ...answer } = question.answer
      const attached =
        pasted.length === 0
          ? ""
          : pasted.length === 1
            ? "an image"
            : `${pasted.length} images`
      const text =
        answer.via === "chat"
          ? `The user answered in chat: ${answer.text}`
          : answer.via === "agent"
            ? `Another agent answered your question with a message: ${answer.text}`
            : !attached
              ? `The user answered: ${answer.text}`
              : answer.text.trim()
                ? `The user answered with ${attached}: ${answer.text}`
                : `The user answered with ${attached}.`
      return {
        output: [{ type: "text" as const, text }, ...pasted],
        details: json({ questionId: id, status: "answered", answer, ...shown }),
      }
    },
  })

registerState({
  key: "questions",
  kinds: ["smith.questions"],
  async read(reader, conversationId, context) {
    const state = await reader.snapshot(QuestionsDoc, conversationId, context)
    const pending = pendingQuestions(state as QuestionsState | undefined)
    return pending.length > 0 ? json(pending) : undefined
  },
})

export function createAskExtension(host?: HostBridge) {
  registerAgentFeature({
    id: "questions",
    order: 30,
    kinds: ["smith.questions"],
    read: (reader, conversationId, context) =>
      reader.snapshot(QuestionsDoc, conversationId, context),
    async onLoad({ conversationId, state, live, context }) {
      if (live || !host) return state
      if (pendingQuestions(state as QuestionsState | undefined).length === 0)
        return state
      const services = await host.ready(context.abortSignal)
      await cancelQuestions(services.harness, conversationId, context)
      return services.harness.snapshot(QuestionsDoc, conversationId, context)
    },
    observe({ value, previous, conversationId }) {
      const before = pendingQuestions(
        previous as QuestionsState | undefined
      ).length
      const after = pendingQuestions(value as QuestionsState | undefined).length
      if (before > 0 && after === 0 && host) {
        void host
          .ready()
          .then((services) => {
            const agent = agentIdOf(conversationId)
            const parent = services.agents.meta(agent).parent
            if (!parent) return
            return services.agents.withdrawReports(parent, (request) =>
              request.startsWith(`report:${agent}:q`)
            )
          })
          .catch((error: unknown) =>
            console.warn("[smith] could not withdraw a closed question:", error)
          )
      }
      return value
    },
    needsInput: (state) =>
      pendingQuestions(state as QuestionsState | undefined).length > 0,
    // The oldest question: the one that the conversation shows first.
    needsInputText: (state) =>
      pendingQuestions(state as QuestionsState | undefined)[0]?.prompt,
    async toolResult({ conversationId, callId, state, context }) {
      if (pendingQuestions(state as QuestionsState | undefined).length === 0)
        return
      const services = await host?.ready(context.abortSignal)
      if (!services) return
      await cancelQuestions(services.harness, conversationId, context, [callId])
    },
    async idle({ conversationId, state, context }) {
      if (pendingQuestions(state as QuestionsState | undefined).length === 0)
        return
      const services = await host?.ready(context.abortSignal)
      if (!services) return
      await cancelQuestions(services.harness, conversationId, context)
    },
    async interrupt({ conversationId, state, context }) {
      if (pendingQuestions(state as QuestionsState | undefined).length === 0)
        return
      const services = await host?.ready(context.abortSignal)
      if (!services) return
      await cancelQuestions(services.harness, conversationId, context)
    },
    async answer({ conversationId, questionId, value, via, images, context }) {
      const services = await host?.ready(context.abortSignal)
      if (!services) return false
      return answerQuestion(
        services.harness,
        conversationId,
        questionId,
        value as QuestionAnswer["value"],
        via,
        context,
        images as NonNullable<QuestionAnswer["images"]>
      )
    },
  })
  return defineExtension({
    name: "ask",
    tools: [createAskTool(host)],
  })
}
