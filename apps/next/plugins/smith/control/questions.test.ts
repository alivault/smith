import assert from "node:assert/strict"
import test from "node:test"
import {
  type Ctx,
  type PiRoamPrincipal,
  type Reference,
  Request,
  type RequestId,
  RequestInbox,
  type RequestView,
  type SessionId,
} from "@earendil-works/pi-roam/v1"
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import {
  LiveDoc,
  OwnerAccess,
  SessionAccess,
} from "@earendil-works/pi-roam/v1/server"
import {
  AgentKind,
  type AgentConversation,
} from "@earendil-works/pi-roam/v1/sessions"
import { Ask } from "../questions/contract.ts"
import { parseAnswer, controlQuestion } from "./questions.ts"

const scope = {
  session: "visible" as SessionId,
  conversation: "7" as ConversationKey,
}
const questionId = "question-1" as RequestId
const reply = { questionId, text: "Grid" }
const input = {
  question: "Which layout?",
  kind: "choice" as const,
  options: ["Grid", { label: "List", description: "Vertical" }],
}

test("Smith form validation covers confirm, text, choice, multi and allowed alternatives", () => {
  const base = { question: "Q" }
  assert.deepEqual(parseAnswer({ ...base, kind: "confirm" }, "yes"), {
    choices: ["Yes"],
    text: "",
  })
  assert.deepEqual(parseAnswer(base, "  Hello\nworld "), {
    choices: [],
    text: "  Hello\nworld ",
  })
  assert.deepEqual(parseAnswer(input, "List"), { choices: ["List"], text: "" })
  assert.deepEqual(parseAnswer({ ...input, allow_other: true }, "Custom"), {
    choices: [],
    text: "Custom",
  })
  const multi = { ...input, kind: "multi" as const }
  assert.deepEqual(parseAnswer(multi, '["Grid","List"]'), {
    choices: ["Grid", "List"],
    text: "",
  })
  for (const value of [
    "",
    " ",
    '["Grid","Grid"]',
    '["unknown"]',
    "[]",
    "[bad",
    "[3]",
    "Grid,List",
    "x".repeat(4001),
  ])
    assert.throws(
      () => parseAnswer(multi, value),
      /^Error: Question or answer unavailable\.$/
    )
})

function fixture() {
  const person = "owner"
  const principal = { kind: "person", person, name: "Owner" }
  const granted = new Set(["read", "respond", "view"])
  const state = { value: { kind: "live" } }
  const live = {
    run: {},
    tools: [{ name: "ask_user", callId: "current", status: "sleeping" }],
  }
  const ref = {
    state,
    granted,
    view: {
      value: {
        conversation: { id: 7 },
        docs: { [LiveDoc.definition.kind]: live },
      },
    },
  } as unknown as Reference<typeof AgentConversation>
  const row = {
    workspace: scope.session,
    conversation: {
      session: scope.session,
      key: scope.conversation,
      toolCall: "current",
    },
    request: questionId,
    type: Ask.name,
    input,
    available: true,
    canAnswer: true,
    expiresAt: Date.now() + 100000,
    outcome: null,
    youAnswered: false,
  } as unknown as RequestView
  const owner = { value: true }
  const main = { value: scope.conversation }
  const calls: unknown[] = []
  const question = {
    granted,
    state,
    read: async () => row,
    answer: async ({ answer }: { answer: unknown }) => {
      calls.push(answer)
      row.outcome = { request: questionId, kind: "resolved", at: row.expiresAt }
      return {
        request: questionId,
        kind: "resolved",
        answers: [{ person, answer }],
      }
    },
  }
  const ctx = {
    principal,
    get: async (type: unknown, args: { request?: string }) => {
      if (type === OwnerAccess) return { owner }
      if (type === SessionAccess)
        return {
          state,
          answer: { value: { agentThing: "agent", ticks: ["read"] } },
        }
      if (type === AgentKind.contract) return { state, main }
      if (type === RequestInbox)
        return {
          actionablePage: async ({ after }: { after?: string }) =>
            after
              ? { rows: [row] }
              : { rows: [{ ...row, workspace: "other" }], next: "more" },
        }
      if (type === Request)
        return {
          ...question,
          read: async () => ({
            ...(await question.read()),
            request: args.request === questionId ? questionId : "wrong-id",
          }),
        }
      throw Error("unexpected contract")
    },
  } as unknown as Ctx<PiRoamPrincipal>
  return { ctx, ref, calls, row, main, live, state, granted, owner, question }
}

test("owner reads only the open actionable Smith question and resolves exactly its ID once", async () => {
  const { ctx, ref, calls } = fixture()
  assert.deepEqual(await controlQuestion(ctx, ref, scope), {
    id: questionId,
    prompt: input.question,
    kind: "choice",
    options: ["Grid", "List"],
    allowOther: false,
  })
  await assert.rejects(
    controlQuestion(ctx, ref, scope, {
      ...reply,
      questionId: "stale" as RequestId,
    })
  )
  await assert.rejects(
    controlQuestion(ctx, ref, scope, { ...reply, text: "private" }),
    /^Error: Question or answer unavailable\.$/
  )
  assert.equal(calls.length, 0)
  assert.deepEqual(await controlQuestion(ctx, ref, scope, reply), {
    answered: true,
  })
  await assert.rejects(controlQuestion(ctx, ref, scope, reply))
  assert.equal(await controlQuestion(ctx, ref, scope), undefined)
  assert.deepEqual(calls, [{ choices: ["Grid"], text: "" }])
})

test("wrong origin, closed requests, lost access, changes during the live read and nonparked tools fail closed", async () => {
  const change: ((f: ReturnType<typeof fixture>) => void)[] = [
    (f) => {
      f.row.type = "other.request"
    },
    (f) => {
      f.row.canAnswer = false
    },
    (f) => {
      f.row.available = false
    },
    (f) => {
      f.row.youAnswered = true
    },
    (f) => {
      f.row.expiresAt = 0 as RequestView["expiresAt"]
    },
    (f) => {
      f.row.conversation!.session = "different" as SessionId
    },
    (f) => {
      f.row.conversation!.key = "1"
    },
    (f) => {
      f.row.conversation!.toolCall = "stale"
    },
    (f) => {
      f.row.conversation = undefined
    },
    (f) => {
      f.live.tools[0]!.status = "done"
    },
    (f) => {
      f.live.tools[0]!.name = "other"
    },
    (f) => {
      f.state.value.kind = "ended"
    },
    (f) => {
      f.owner.value = false
    },
    (f) => {
      f.main.value = "8" as ConversationKey
    },
    (f) => {
      f.granted.clear()
    },
    (f) => {
      f.granted.delete("respond")
    },
    (f) => {
      f.question.read = async () => {
        f.owner.value = false
        return f.row
      }
    },
    (f) => {
      f.question.read = async () => {
        f.main.value = "8" as ConversationKey
        return f.row
      }
    },
  ]
  for (const mutate of change) {
    const f = fixture()
    mutate(f)
    await assert.rejects(controlQuestion(f.ctx, f.ref, scope, reply))
    assert.equal(f.calls.length, 0)
  }
})
