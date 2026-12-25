import {
  checkValue,
  type Ctx,
  epochNow,
  type PiRoamPrincipal,
  type Reference,
  Request,
  type RequestId,
  RequestInbox,
  type RequestView,
  type SessionId,
  str,
  withTicks,
} from "@earendil-works/pi-roam/v1"
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import {
  callerKey,
  type ConversationView,
  LiveDoc,
  type LiveState,
  OwnerAccess,
  SessionAccess,
} from "@earendil-works/pi-roam/v1/server"
import {
  type AgentConversation,
  AgentKind,
} from "@earendil-works/pi-roam/v1/sessions"
import { Answer, Ask, Input, optionsFor, valid } from "../questions/contract.ts"

export const questionId = str<RequestId>({
  min: 1,
  max: 200,
  pattern: "^[a-zA-Z0-9_-]+$",
})
export const answerText = str({ min: 1, max: 4000 })
const unavailable = () => new Error("Question or answer unavailable.")

type Scope = { session: SessionId; conversation: ConversationKey }
type Reply = { questionId: RequestId; text: string }

// Resolve only an offered label, an explicit JSON array of labels for multi,
// or text where the very same Smith form would accept it. Never send a message.
export function parseAnswer(input: Input, text: string): Answer {
  if (checkValue(answerText, text) !== undefined || !text.trim())
    throw unavailable()
  const options = optionsFor(input)
  const label = options.find(
    (row) =>
      row.label === text ||
      row.label.trim() === text.trim() ||
      (input.kind === "confirm" &&
        row.label.toLowerCase() === text.trim().toLowerCase())
  )
  let answer: unknown
  if (label) answer = { choices: [label.label], text: "" }
  else if (input.kind === "multi" && text.trimStart().startsWith("[")) {
    try {
      answer = { choices: JSON.parse(text), text: "" }
    } catch {
      throw unavailable()
    }
  } else answer = { choices: [], text }
  if (
    checkValue(Answer, answer) !== undefined ||
    !valid(input, answer as Answer)
  )
    throw unavailable()
  return answer as Answer
}

function parked(live: LiveState | undefined) {
  return (
    live?.tools?.filter(
      (tool) =>
        tool.name === "ask_user" &&
        (tool.status === "waiting" || tool.status === "sleeping")
    ) ?? []
  )
}

// The inbox and request are projected by Roam for this person. The conversation
// link disappears without transcript visibility. Bind to this invocation too:
// another pending request in the same session is not interchangeable.
export function matchingInput(
  row: RequestView,
  scope: Scope,
  live: LiveState | undefined
): Input | undefined {
  if (
    row.type !== Ask.name ||
    row.workspace !== scope.session ||
    row.conversation?.session !== scope.session ||
    row.conversation.key !== scope.conversation ||
    !row.conversation.toolCall ||
    !parked(live).some((tool) => tool.callId === row.conversation?.toolCall) ||
    !row.available ||
    !row.canAnswer ||
    row.youAnswered ||
    row.youDeclined ||
    row.outcome !== null ||
    row.expiresAt <= epochNow() ||
    checkValue(questionId, row.request) !== undefined ||
    checkValue(Input, row.input) !== undefined
  )
    return
  return row.input as Input
}

function describe(id: RequestId, input: Input) {
  const options = optionsFor(input).map((option) => option.label)
  return {
    id,
    prompt: input.question,
    kind: input.kind ?? (options.length ? "choice" : "text"),
    options,
    allowOther: input.allow_other === true,
    ...(input.placeholder !== undefined
      ? { placeholder: input.placeholder }
      : {}),
  }
}

// Only the OS owner's impersonated person context from control/server.ts.
// Never inspect request tables or use the server/worker as a responder.
export async function controlQuestion(
  ctx: Ctx<PiRoamPrincipal>,
  ref: Reference<typeof AgentConversation>,
  scope: Scope,
  reply?: Reply
) {
  const { session, conversation } = scope
  const person = ctx.principal
  if (person?.kind !== "person") throw unavailable()
  const live = () => {
    const view = withTicks(ref, "read")?.view.value as
      | ConversationView
      | null
      | undefined
    if (
      !view ||
      ref.state.value.kind !== "live" ||
      String(view.conversation.id) !== conversation
    )
      throw unavailable()
    return view.docs[LiveDoc.definition.kind] as LiveState | undefined
  }
  if (!parked(live()).length) {
    if (reply) throw unavailable()
    return
  }
  const key = { callerKey: callerKey(person) }
  const owner = await ctx.get(OwnerAccess, key)
  const access = await ctx.get(SessionAccess, { session, ...key })
  const thing = access.answer.value?.agentThing
  if (!thing || !owner.owner.value) throw unavailable()
  const agent = await ctx.get(AgentKind.contract, { workspace: session, thing })
  const current = () => {
    const now = access.answer.value
    if (
      !owner.owner.value ||
      access.state.value.kind !== "live" ||
      now?.agentThing !== thing ||
      !now.ticks.includes("read") ||
      agent.state.value.kind !== "live" ||
      agent.main.value !== conversation
    )
      throw unavailable()
    return live()
  }
  current()
  let id = reply?.questionId
  if (!reply) {
    const inbox = await ctx.get(RequestInbox, {})
    let after: RequestId | undefined
    for (let i = 0; i < 10; i++) {
      const page = await inbox.actionablePage(
        { limit: 50, ...(after ? { after } : {}) },
        ctx
      )
      const state = current()
      const match = page.rows.find(
        (row) => matchingInput(row, scope, state) !== undefined
      )
      if (match) {
        id = match.request
        break
      }
      if (!page.next) break
      after = page.next
    }
    if (!id) return
  }
  if (!id || checkValue(questionId, id) !== undefined) throw unavailable()
  const held = await ctx.get(Request, { request: id })
  const request = withTicks(held, "view", "respond")
  if (!request) throw unavailable()
  const row = await request.read({}, ctx)
  const input = matchingInput(row, scope, current())
  if (
    !input ||
    row.request !== id ||
    held.state.value.kind !== "live" ||
    !withTicks(held, "view", "respond")
  ) {
    if (reply) throw unavailable()
    return
  }
  if (!reply) return describe(id, input)
  // Roam's Request.answer transaction verifies eligibility and open state
  // again. Do not return the outcome: it contains the answer and identities.
  const answer = parseAnswer(input, reply.text)
  const result = await request.answer({ answer }, ctx)
  if (
    result?.kind !== "resolved" ||
    result.request !== id ||
    !result.answers.some((item) => item.person === person.person)
  )
    throw unavailable()
  return { answered: true as const }
}
