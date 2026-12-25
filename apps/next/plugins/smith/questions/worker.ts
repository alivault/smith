import {
  checkValue,
  type FacetSelf,
  forbidden,
  type JsonValue,
  type RequestId,
  SessionRequestWrites,
  withTicks,
} from "@earendil-works/pi-roam/v1"
import {
  chord,
  raiseAsAgents,
  RequestSettled,
} from "@earendil-works/pi-roam/v1/worker"
import {
  againWhen,
  defineTool,
  managedPart,
  switchesTools,
  thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness"
import { smith } from "../plugin.ts"
import {
  Answer,
  Ask,
  Input,
  optionsFor,
  QuestionTools,
  seed,
  switches,
} from "./contract.ts"

const memo = smith.id("asked")
const reply = (text: string, isError = false) => ({
  output: [{ type: "text" as const, text }],
  isError,
})

function askTool(allowed: () => boolean) {
  return defineTool<typeof Input, JsonValue, { request: RequestId }>({
    name: "ask_user",
    direct: true,
    scope: "main",
    callers: ["model"],
    replay: "safe",
    description:
      "Ask the user a question and wait for their answer. Use for decisions you cannot make yourself. With options, choose kind choice (default) or multi. Set allow_other for a written alternative. For Yes/No use confirm. Without options the answer is free text. Do not request secrets: answers go to the conversation.",
    parameters: Input,
    async execute(input, api, context) {
      if (!allowed()) throw forbidden("Smith questions are disabled here.")
      let request =
        api.checkpoint?.request ?? (await api.memo<RequestId>(memo, context))
      if (!request) {
        const labels = optionsFor(input).map((option) => option.label.trim())
        if (
          !input.question.trim() ||
          labels.some((label) => !label) ||
          new Set(labels).size !== labels.length ||
          (!labels.length &&
            (input.kind === "multi" || input.kind === "choice")) ||
          (input.options && (input.kind === "text" || input.kind === "confirm"))
        ) {
          return reply(
            "Supply a question and distinct options for choice or multi only.",
            true
          )
        }
        // The invocation is idempotent even across a crash before the checkpoint.
        const receipt = await raiseAsAgents(Ask, { input, why: "" }, context)
        request = await api.memo(memo, receipt.request, context)
        if (receipt.status !== "open" && receipt.status !== "resolved")
          return reply(`Question ${receipt.status}.`)
      }
      const signal = await api.readSignal(RequestSettled, request, context)
      if (!signal)
        return {
          kind: "sleep",
          signals: [RequestSettled.key(request)],
          checkpoint: { request },
        }
      if (signal.kind !== "value") return reply("No answer received.", true)
      const { status, result } = signal.value
      if (status !== "resolved") return reply(`Question ${status}.`)
      if (checkValue(Answer, result) !== undefined)
        return reply("Invalid answer.", true)
      const { choices, text } = result as Answer
      return reply([...choices, text].filter(Boolean).join(", "))
    },
    async cancel(_input, api, context) {
      const request =
        api.checkpoint?.request ?? (await api.memo<RequestId>(memo, context))
      if (!request) return
      await chord(async (ctx) => {
        if (ctx.principal?.kind !== "worker")
          throw forbidden("Only the session worker can withdraw this question.")
        const writes = await ctx.get(SessionRequestWrites, {
          session: ctx.principal.session,
        })
        await writes.withdraw({ request }, ctx)
      }, context)
    },
  })
}

export function questionTools(self: FacetSelf) {
  switchesTools(self, QuestionTools, {
    description: "Manage Smith question tools.",
    names: switches,
    seed,
  })
  // switchedTools is for code mode. This direct model tool follows the same
  // nearest-place, live Use and switch checks when offered and when called.
  let current: string | undefined
  thingHarness(self, QuestionTools, (things) => {
    const nearest = things.at(-1)
    current = nearest?.thing
    if (!nearest) return {}
    const use = withTicks(nearest.ref, "use")
    if (!use) return {}
    const disabled = use.disabled.value
    const allowed = () =>
      current === nearest.thing &&
      nearest.ref.state.value.kind === "live" &&
      withTicks(nearest.ref, "use")?.disabled.value.includes("ask") === false
    return {
      tools: disabled.includes("ask") ? [] : [askTool(allowed)],
      again: againWhen([use.disabled], (off) => off.join(",")),
      ...managedPart(disabled),
    }
  })
}
