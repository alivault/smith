import { createHash, randomUUID } from "node:crypto"

import { withAbortSignal, type Context } from "@earendil-works/chord/context"
import Type from "typebox"
import {
  AgentDoc,
  defineDoc,
  defineExtension,
  defineTask,
  defineTool,
  type ConversationId,
  type EntryId,
  type EntryRecord,
  type Harness,
  type JsonObject,
  type ToolExecutionApi,
  type Tx,
} from "@earendil-works/pi-durable"

import {
  NO_REPLY_NOTE,
  QUESTION_FOR_USER,
} from "../../../src/lib/smith/agent-notice.ts"
import {
  aroundText,
  formatSearchResult,
  type AgentSearchResult,
  type AroundResult,
} from "../core/agent-search.ts"
import { bashCalls, commandLine, formatDuration } from "../core/bash-calls.ts"
import type { PendingEdit } from "../core/agents.ts"
import type { QueuedItem } from "../core/queue.ts"
import { StringEnum } from "../core/schema.ts"
import { projectOf } from "../core/no-project.ts"
import { createWorktree, discardWorktree } from "../services/worktree.ts"
import {
  conversationOf,
  agentIdOf,
  type HostAgents,
  type HostBridge,
  type HostServices,
} from "./host.ts"
import {
  allProfiles,
  findProfile,
  missingToolsText,
  nameList,
  PROFILE_GUIDE,
  spawnRefusal,
  toolAccess,
  type ToolLimits,
} from "../core/profiles.ts"
import { sandboxAvailable } from "../core/sandbox.ts"
import { pendingQuestions, QuestionsDoc, type QuestionsState } from "./ask.ts"
import {
  questionText,
  questionView,
  type QuestionView,
} from "../core/question-text.ts"
import type { OpenQuestion } from "../control/agent-route.ts"
import { waitingFor } from "../core/agent-features.ts"
import { isReport } from "../core/reports.ts"
import { clip, deniedAction, errorResult, json, textResult } from "./util.ts"
import { visiblePartText } from "../core/narration.ts"
import { STOPPED_ANSWER } from "../control/agent-route.ts"

export function normalizeAgentId(value: string) {
  const trimmed = value.trim().replace(/^smith:/, "")
  return /^\d+$/.test(trimmed) ? `s${trimmed}` : trimmed
}

function entryText(entry: EntryRecord) {
  const message = entry.model?.[0] as
    | { role?: string; content?: unknown }
    | undefined
  if (!message) return ""
  if (typeof message.content === "string") return message.content
  if (!Array.isArray(message.content)) return ""
  return (
    message.content as Array<{ type?: string; text?: string; name?: string }>
  )
    .map((part) =>
      part.type === "toolCall"
        ? `[tool call: ${part.name}]`
        : (visiblePartText(part) ?? "")
    )
    .filter(Boolean)
    .join("\n")
}

export { STOPPED_ANSWER }

export async function lastAnswerEntry(
  harness: Pick<Harness, "conversation">,
  conversationId: ConversationId,
  context: Context,
  at?: EntryId
): Promise<{ text: string; id?: EntryId } | undefined> {
  const conversation = await harness.conversation(conversationId, context)
  if (!conversation) return undefined
  const view = await conversation.context(
    context,
    at === undefined ? undefined : { at }
  )
  let stopped = false
  for (let index = view.entries.length - 1; index >= 0; index -= 1) {
    const entry = view.entries[index]!
    if (entry.kind === "pi.user") break
    const message = entry.model?.[0] as
      | { stopReason?: string; errorMessage?: string }
      | undefined
    if (entry.kind === "pi.tool-result" && /\baborted\b/.test(entryText(entry)))
      stopped = true
    if (entry.kind !== "pi.assistant") continue
    if (message?.stopReason === "aborted") stopped = true
    const text = entryText(entry)
      .split("\n")
      .filter((line) => !line.startsWith("[tool call:"))
      .join("\n")
      .trim()
    if (text) return { text, id: entry.id }
    if (message?.stopReason === "error")
      return {
        text: `(the turn failed: ${message.errorMessage ?? "unknown error"})`,
        id: entry.id,
      }
  }
  if (!stopped) return undefined
  const last = view.entries.at(-1)
  return { text: STOPPED_ANSWER, ...(last ? { id: last.id } : {}) }
}

export async function lastAnswer(
  harness: Pick<Harness, "conversation">,
  conversationId: ConversationId,
  context: Context,
  at?: EntryId
) {
  return (await lastAnswerEntry(harness, conversationId, context, at))?.text
}

export function answerKey(answer: string, id?: EntryId | number | string) {
  return id !== undefined
    ? `e${String(id)}`
    : `h${createHash("sha1").update(answer).digest("hex").slice(0, 12)}`
}

export const DeliveredDoc = defineDoc<{ items: Record<string, string[]> }>({
  kind: "smith.delivered",
  checkpointWhen: () => false,
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ items: {} }),
})

const MAX_DELIVERED = 100

async function addDelivered(
  tx: Tx,
  watcher: ConversationId,
  marks: Array<{ agent: string; key: string }>
) {
  const draft = await tx.doc(DeliveredDoc, watcher)
  for (const { agent, key } of marks) {
    const keys = (draft.items[agent] ?? []).filter((item) => item !== key)
    keys.push(key)
    draft.items[agent] = keys.slice(-MAX_DELIVERED)
  }
}

function reportRequest(agent: string, key: string) {
  return `report:${agent}:${key}`
}

async function markDelivered(
  agents: Pick<HostAgents, "withdrawReports">,
  api: Pick<ToolExecutionApi, "commit" | "conversationId">,
  marks: Array<{ agent: string; key: string }>,
  context: Context
) {
  if (marks.length === 0) return
  await api.commit((tx) => addDelivered(tx, api.conversationId, marks), context)
  const requests = new Set(
    marks.map(({ agent, key }) => reportRequest(agent, key))
  )
  await agents.withdrawReports(agentIdOf(api.conversationId), (request) =>
    requests.has(request)
  )
}

async function sendReport(
  services: Pick<HostServices, "agents" | "harness" | "messages">,
  input: {
    text: string
    parent: string
    agent: string
    key: string | undefined
    fallbackKey: string
    stale?: () => Promise<boolean>
    message: () => string
  },
  context: Context
) {
  const { agents, harness } = services
  const watcher = conversationOf(input.parent)
  const seen = async () =>
    (input.key !== undefined &&
      (await wasDelivered(
        harness,
        watcher,
        input.agent,
        input.key,
        context
      ))) ||
    (await input.stale?.())
  if (!agents.has(input.parent) || (await seen())) return
  const request = reportRequest(input.agent, input.key ?? input.fallbackKey)
  await agents.followUp(input.parent, input.message(), request, input.agent)
  services.messages?.note({
    from: input.agent,
    to: input.parent,
    text: input.text,
  })
  if (await seen())
    await agents.withdrawReports(input.parent, (id) => id === request)
}

function currentAgent(
  services: { agents: { current(id: string): string | undefined } },
  conversation: number
) {
  const id = agentIdOf(conversation as unknown as ConversationId)
  return services.agents.current(id) ?? id
}

async function wasDelivered(
  harness: Pick<Harness, "snapshot">,
  watcher: ConversationId,
  agent: string,
  key: string,
  context: Context
) {
  const state = await harness.snapshot(DeliveredDoc, watcher, context)
  return Boolean(state?.items[agent]?.includes(key))
}

const READ_LIMIT = 40_000

export async function transcriptText(
  harness: Pick<Harness, "conversation">,
  conversationId: ConversationId,
  options: { last: number; includeTools: boolean },
  context: Context
) {
  const conversation = await harness.conversation(conversationId, context)
  if (!conversation) return undefined
  const view = await conversation.context(context)
  const parts: string[] = []
  const keys = new Map<number, string>()
  for (const entry of view.entries) {
    if (entry.kind === "pi.user") parts.push(`## User\n${entryText(entry)}`)
    else if (entry.kind === "pi.assistant") {
      const text = entryText(entry)
      if (text) {
        if (
          text
            .split("\n")
            .some((line) => line.trim() && !line.startsWith("[tool call:"))
        )
          keys.set(parts.length, answerKey(text, entry.id))
        parts.push(`## Assistant\n${text}`)
      }
    } else if (entry.kind === "pi.tool-result" && options.includeTools) {
      const message = entry.model?.[0] as { toolName?: string } | undefined
      parts.push(
        `## Tool result (${message?.toolName ?? "tool"})\n${clip(entryText(entry), 2000)}`
      )
    } else if (entry.kind === "pi.compaction") {
      parts.push(`## Summary of earlier work\n${entryText(entry)}`)
    }
  }
  const start = Math.max(0, parts.length - Math.max(1, options.last))
  const shown = parts.slice(start)
  const answerKeys: string[] = []
  let length = 0
  for (const [i, part] of shown.entries()) {
    length += part.length + (i ? 2 : 0)
    if (length > READ_LIMIT) break
    const key = keys.get(start + i)
    if (key) answerKeys.push(key)
  }
  return { text: shown.join("\n\n"), answerKeys }
}

export function isQuestion(answer: string, needsInput: boolean) {
  if (needsInput) return true
  const text = answer.trim()
  if (/^(?:[*_#>\s]*)question\b/i.test(text)) return true
  const lastLine = text.split("\n").at(-1)?.trim() ?? ""
  return /\?[*_)\s]*$/.test(lastLine)
}

export type SubagentMessageKind = "question" | "done" | "waiting"

export function subagentMessageKind(
  answer: string,
  needsInput: boolean,
  waiting: string | undefined
): SubagentMessageKind {
  if (isQuestion(answer, needsInput)) return "question"
  return waiting ? "waiting" : "done"
}

export async function waitingOn(
  harness: Pick<Harness, "snapshot" | "snapshotAsOf" | "commit">,
  conversationId: ConversationId,
  context: Context
) {
  return waitingFor(harness, conversationId, context)
}

export async function openQuestions(
  harness: Pick<Harness, "snapshot">,
  conversationId: ConversationId,
  context: Context
): Promise<QuestionView[]> {
  const state = await harness.snapshot(QuestionsDoc, conversationId, context)
  return pendingQuestions(state as QuestionsState | undefined).map(questionView)
}

function remoteQuestion(question: OpenQuestion | undefined) {
  if (!question) return []
  return [
    question.view ?? {
      prompt: question.prompt,
      kind: question.options?.length ? "choice" : "text",
      ...(question.options?.length
        ? { options: question.options.map((label) => ({ label })) }
        : {}),
    },
  ]
}

export function questionGuidance(name: string) {
  return `Answer it with agents send (id ${name}): your message answers its question. Answer it yourself only when the user's instructions already give the answer. Otherwise ask the user with your own ask_user (the same question and options), then send the answer on. The user can also answer it in Smith.`
}

function openQuestionBlock(
  name: string,
  questions: readonly QuestionView[],
  canAnswer: boolean
) {
  if (questions.length === 0) return ""
  return `${questionText(questions)}\n${canAnswer ? questionGuidance(name) : QUESTION_FOR_USER}`
}

export function reportMessage(input: {
  name: string
  title: string
  answer: string
  needsInput: boolean
  questions?: readonly QuestionView[]
  subagent: boolean
  canAnswer?: boolean
  archiveHint?: boolean
}) {
  const canAnswer = input.canAnswer ?? input.subagent
  const who = `${input.subagent ? "Subagent" : "Agent"} ${input.name}`
  const questions = input.needsInput ? (input.questions ?? []) : []
  const question = isQuestion(input.answer, input.needsInput)
  const head = question
    ? `[${who}: question] ${input.title}`
    : `[${who}: done${input.answer === STOPPED_ANSWER ? ", stopped" : ""}] ${input.title}`
  return [
    head,
    questions.length > 0 && input.answer === "(no answer)"
      ? ""
      : clip(input.answer, questions.length > 0 ? 4000 : 12_000),
    questions.length > 0
      ? `It waits for the user in ask_user.\n\n${questionText(questions)}\n\n${canAnswer ? questionGuidance(input.name) : QUESTION_FOR_USER}`
      : "",
    question
      ? questions.length > 0
        ? ""
        : input.needsInput
          ? canAnswer
            ? `It waits for the user in its ask_user question. You can also answer with agents send (id ${input.name}).`
            : QUESTION_FOR_USER
          : `Answer it with agents send (id ${input.name}). To give it a tool, use agents send with add.`
      : input.archiveHint
        ? `(When its work is merged or you no longer need it, archive it: agents archive ${input.name}.)`
        : "",
  ]
    .filter(Boolean)
    .join("\n")
}

type ReportInput = {
  parent: number
  child: string
  childTitle: string
  key: string
  request?: string
}

export async function answerTo(
  harness: Pick<Harness, "commit" | "conversation">,
  agent: ConversationId,
  request: string,
  context: Context
) {
  const record = await harness.commit(
    (tx) => tx.submissionByRequest(agent, request),
    context
  )
  if (record?.type !== "input" || record.status !== "done") return undefined
  const answer = await lastAnswerEntry(harness, agent, context, record.answer)
  return answer
    ? { text: answer.text, id: answer.id ?? record.answer }
    : undefined
}

type ReportCheckpoint =
  | {
      phase: "wait"
      asked?: string[]
    }
  | {
      phase: "report"
      answer: string
      answerKey?: string
      questions?: QuestionView[]
      asked?: string[]
    }

function childEvents(
  harness: Pick<Harness, "observeCommits">,
  target: ConversationId,
  signal: AbortSignal,
  questionsOnly: boolean
) {
  let wake!: () => void
  let fired = false
  let settling: NodeJS.Timeout | undefined
  const changed = new Promise<void>((resolve) => {
    wake = () => {
      fired = true
      resolve()
    }
  })
  const observer = harness.observeCommits({
    advance({ changes }) {
      for (const change of changes) {
        if (change.type === "document" && change.conversationId === target) {
          const kind = change.record.kind
          if (
            kind === "smith.questions" ||
            (!questionsOnly && kind === "pi.live")
          )
            return wake()
          if (
            !questionsOnly &&
            (kind === "smith.jobs" || kind === "smith.timers")
          )
            settling ??= setTimeout(wake, 3000)
        }
        if (
          !questionsOnly &&
          change.type === "task" &&
          change.value.conversationId === target &&
          isReport(change.value)
        )
          return wake()
      }
    },
    end: wake,
  })
  signal.addEventListener("abort", wake, { once: true })
  if (signal.aborted) wake()
  return {
    changed,
    get fired() {
      return fired
    },
    detach() {
      clearTimeout(settling)
      observer.detach()
      signal.removeEventListener("abort", wake)
    },
  }
}

async function idleOrAsking(
  handle: { waitForIdle(context: Context): Promise<unknown> },
  harness: Pick<Harness, "snapshot" | "observeCommits">,
  target: ConversationId,
  asked: readonly string[],
  context: Context
) {
  const stop = new AbortController()
  const scoped = withAbortSignal(stop.signal, context)
  const idle = handle.waitForIdle(scoped).then(
    () => undefined,
    (error: unknown) => {
      if (!stop.signal.aborted || context.abortSignal?.aborted) throw error
    }
  )
  const asking = async () => {
    while (!stop.signal.aborted) {
      const events = childEvents(harness, target, stop.signal, true)
      try {
        const open = await openQuestions(harness, target, scoped)
        if (open.some((question) => !asked.includes(question.id ?? ""))) return
        await events.changed
      } finally {
        events.detach()
      }
    }
  }
  try {
    await Promise.race([idle, asking()])
  } finally {
    stop.abort()
  }
}

function createReportTask(host: HostBridge) {
  return defineTask<ReportInput, ReportCheckpoint, null>({
    name: "smith.child-report",
    version: 1,
    initial: () => ({ phase: "wait" }),
    phases: {
      wait: async (task, runtime, context) => {
        const services = await host.ready(runtime.signal)
        const target = conversationOf(task.input.child)
        const handle = await runtime.conversation(target, context)
        const asked = task.state.checkpoint.asked ?? []
        let answer: string
        let key: string
        let questions: QuestionView[]
        let first = true
        for (;;) {
          if (handle)
            await idleOrAsking(handle, services.harness, target, asked, context)
          const events = childEvents(
            services.harness,
            target,
            runtime.signal,
            false
          )
          try {
            const own =
              first && task.input.request
                ? await answerTo(
                    services.harness,
                    target,
                    task.input.request,
                    context
                  )
                : undefined
            const found =
              own ?? (await lastAnswerEntry(services.harness, target, context))
            answer = found?.text ?? "(no answer)"
            key = answerKey(answer, found?.id)
            questions = (
              await openQuestions(services.harness, target, context)
            ).filter((question) => !asked.includes(question.id ?? ""))
            if (questions[0]?.id) key = `q${questions[0].id}`
            const needsInput =
              questions.length > 0 ||
              Boolean(
                services.agents
                  .list({})
                  .find((agent) => agent.id === task.input.child)?.needsInput
              )
            if (
              !handle ||
              questions.length > 0 ||
              isQuestion(answer, needsInput)
            )
              break
            const waiting = await waitingOn(services.harness, target, context)
            runtime.signal.throwIfAborted()
            if (!waiting && !events.fired) break
            if (waiting) first = false
            await events.changed
            runtime.signal.throwIfAborted()
          } finally {
            events.detach()
          }
        }
        await runtime.commit(
          () => ({
            status: "running",
            checkpoint: {
              phase: "report",
              answer,
              answerKey: key,
              ...(questions.length > 0 ? { questions } : {}),
              ...(asked.length > 0 ? { asked } : {}),
            },
          }),
          context
        )
      },
      report: async (task, runtime, context) => {
        const { input } = task
        const checkpoint = task.state.checkpoint
        const services = await host.ready(runtime.signal)
        const questions = checkpoint.questions ?? []
        const target = conversationOf(input.child)
        const reported = questions.flatMap((question) =>
          question.id ? [question.id] : []
        )
        const stale = async () => {
          if (
            services.agents.has(input.child) &&
            services.agents.meta(input.child).archived
          )
            return true
          return (
            reported.length > 0 &&
            !(await openQuestions(services.harness, target, context)).some(
              (question) => reported.includes(question.id ?? "")
            )
          )
        }
        const needsInput =
          questions.length > 0 ||
          Boolean(
            services.agents.list({}).find((agent) => agent.id === input.child)
              ?.needsInput
          )
        const parent = currentAgent(services, input.parent)
        await sendReport(
          services,
          {
            parent,
            stale,
            text: questions[0]?.prompt ?? checkpoint.answer,
            agent: input.child,
            key: checkpoint.answerKey,
            fallbackKey: input.key,
            message: () =>
              reportMessage({
                name: input.child,
                title: input.childTitle,
                answer: checkpoint.answer,
                needsInput,
                questions,
                subagent:
                  services.agents.has(input.child) &&
                  services.agents.meta(input.child).parent === parent,
                archiveHint:
                  services.agents.has(input.child) &&
                  services.agents.meta(input.child).parent === parent,
              }),
          },
          context
        )
        await runtime.commit(
          () =>
            reported.length > 0
              ? {
                  status: "running",
                  checkpoint: {
                    phase: "wait",
                    asked: [...(checkpoint.asked ?? []), ...reported].slice(
                      -20
                    ),
                  },
                }
              : {
                  status: "terminal",
                  outcome: { status: "completed", result: null },
                },
          context
        )
      },
    },
    abort: async (_task, runtime, context) => {
      await runtime.commit(
        () => ({
          status: "terminal",
          outcome: { status: "aborted", reason: "cancelled" },
        }),
        context
      )
    },
  })
}

function parseModel(
  value: string | undefined
): { provider: string; modelId: string } | string | undefined {
  if (!value?.trim()) return undefined
  const trimmed = value.trim()
  const slash = trimmed.indexOf("/")
  return slash > 0
    ? { provider: trimmed.slice(0, slash), modelId: trimmed.slice(slash + 1) }
    : trimmed
}

type RemoteConnection = NonNullable<
  ReturnType<NonNullable<HostServices["machines"]>["find"]>
>

type RemoteAgent = {
  agentId: string
  title: string
  cwd: string
  busy: boolean
  needsInput: boolean
  question?: OpenQuestion
  waiting?: string
  worktree?: { path: string; branch: string }
  running?: string[]
}

export function runningToolLines(
  agents: Pick<HostServices["agents"], "runningTools">,
  id: string,
  now = Date.now()
) {
  const bash = bashCalls().filter((call) => call.agentId === id)
  return agents.runningTools(id).map((tool) => {
    const call = bash.find(
      (item) =>
        item.callId === tool.callId || item.callId.startsWith(`${tool.callId}/`)
    )
    const ran = `running ${tool.name} for ${formatDuration(now - tool.startedAt)}`
    if (!call) return ran
    const silent = now - call.lastOutputAt
    return `${ran}${tool.name === "bash" ? "" : " (bash)"}${silent >= 60_000 ? `, no output for ${formatDuration(silent)}` : ""}: ${commandLine(call.command, 120)}`
  })
}

const ANSWERED_NOTE = " Your message answered its open ask_user question."
const QUESTION_OPEN_NOTE =
  " It waits for the user's answer to a question, so your message waits in its queue until then."

function questionNote(sent: { answered?: boolean }, needsInput?: boolean) {
  if (sent.answered) return ANSWERED_NOTE
  return needsInput ? QUESTION_OPEN_NOTE : ""
}

const WAITING_POLL_MS = 3000

function status(item: {
  busy: boolean
  needsInput: boolean
  unread?: boolean
  waiting?: string
}) {
  if (item.needsInput) return "waiting for the user"
  if (item.busy) return "working"
  if (item.waiting === "subagents") return "waiting for subagents"
  if (item.waiting) return `waiting on ${item.waiting}`
  return item.unread ? "idle, unread" : "idle"
}

const MACHINE_PARAMETER = Type.Optional(
  Type.String({
    description:
      "Another machine of this Smith hub (label or ID); default: this one",
  })
)

export function remoteTarget(
  services: HostServices,
  machine: string | undefined,
  id?: string
): { connection: RemoteConnection; id?: string } | undefined {
  const prefixed = id ? /^([^:\s]+):(.+)$/.exec(id.trim()) : null
  const name =
    machine?.trim() ||
    (prefixed &&
    prefixed[1] !== "smith" &&
    services.machines?.find(prefixed[1]!)
      ? prefixed[1]
      : undefined)
  if (!name || name === "local") return undefined
  const connection = services.machines?.find(name)
  if (!connection) {
    const known = services.machines?.list().map((entry) => entry.label) ?? []
    throw new Error(
      `Unknown machine: ${name}.${known.length ? ` Machines: ${known.join(", ")}.` : " This Smith has no other machines."}`
    )
  }
  if (!connection.online)
    throw new Error(
      `${connection.profile.label} is ${connection.state}. Try again when it is online.`
    )
  const agentId =
    id === undefined
      ? undefined
      : normalizeAgentId(
          prefixed && !machine?.trim()
            ? prefixed[2]!
            : id.replace(/^[^:]+:/, "")
        )
  return { connection, ...(agentId ? { id: agentId } : {}) }
}

function remoteName(connection: RemoteConnection, id: string) {
  return `${connection.profile.label}:${id}`
}

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error("Aborted"))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort)
      resolve()
    }, ms)
    const abort = () => {
      clearTimeout(timer)
      reject(signal?.reason ?? new Error("Aborted"))
    }
    signal?.addEventListener("abort", abort, { once: true })
  })
}

async function remoteWait(
  connection: RemoteConnection,
  id: string,
  deadline: number | undefined,
  signal?: AbortSignal,
  asked: readonly string[] = []
) {
  for (;;) {
    if (signal?.aborted) throw signal.reason ?? new Error("Aborted")
    const left = deadline === undefined ? 25_000 : deadline - Date.now()
    if (left <= 0) return undefined
    const result = (await connection.request(
      "GET",
      `/api/machine/agent/wait?id=${encodeURIComponent(id)}&timeoutMs=${Math.min(25_000, left)}`,
      { timeoutMs: 45_000 }
    )) as RemoteAgent & { idle: boolean; answer?: string; answerId?: number }
    if (
      result.idle ||
      (result.needsInput &&
        result.question &&
        !asked.includes(result.question.id))
    )
      return result
  }
}

type RemoteReportInput = {
  parent: number
  machine: string
  child: string
  childTitle: string
  key: string
}

type RemoteReportCheckpoint =
  | {
      phase: "wait"
      asked?: string[]
    }
  | {
      phase: "report"
      answer: string
      needsInput: boolean
      question?: OpenQuestion
      asked?: string[]
      answerKey?: string
    }

function createRemoteReportTask(host: HostBridge) {
  return defineTask<RemoteReportInput, RemoteReportCheckpoint, null>({
    name: "smith.remote-child-report",
    version: 1,
    initial: () => ({ phase: "wait" }),
    phases: {
      wait: async (task, runtime, context) => {
        let answer: string | undefined
        let answerId: number | undefined
        let needsInput = false
        let question: OpenQuestion | undefined
        const asked = task.state.checkpoint.asked ?? []
        for (;;) {
          const services = await host.ready(runtime.signal)
          const connection = services.machines?.find(task.input.machine)
          if (!connection) {
            answer = "(the machine was removed from this hub)"
            break
          }
          try {
            if (!connection.online) throw new Error("offline")
            const result = await remoteWait(
              connection,
              task.input.child,
              undefined,
              runtime.signal,
              asked
            )
            if (result) {
              answer = result.answer ?? "(no answer)"
              answerId = result.answerId
              needsInput = result.needsInput
              question =
                result.question && !asked.includes(result.question.id)
                  ? result.question
                  : undefined
              if (
                question ||
                subagentMessageKind(answer, needsInput, result.waiting) !==
                  "waiting"
              )
                break
              await sleep(WAITING_POLL_MS, runtime.signal)
              continue
            }
          } catch (error) {
            if (runtime.signal.aborted) throw error
            await sleep(15_000, runtime.signal)
          }
        }
        await runtime.commit(
          () => ({
            status: "running",
            checkpoint: {
              phase: "report",
              answer,
              needsInput,
              ...(question ? { question } : {}),
              ...(asked.length > 0 ? { asked } : {}),
              answerKey: question
                ? `q${question.id}`
                : answerKey(answer, answerId),
            },
          }),
          context
        )
      },
      report: async (task, runtime, context) => {
        const { input } = task
        const checkpoint = task.state.checkpoint
        const services = await host.ready(runtime.signal)
        const label =
          services.machines?.find(input.machine)?.profile.label ?? input.machine
        const name = `${label}:${input.child}`
        await sendReport(
          services,
          {
            parent: currentAgent(services, input.parent),
            agent: `${input.machine}:${input.child}`,
            text: checkpoint.question?.prompt ?? checkpoint.answer,
            key: checkpoint.answerKey,
            fallbackKey: input.key,
            message: () =>
              reportMessage({
                name,
                title: input.childTitle,
                answer: checkpoint.answer,
                needsInput: checkpoint.needsInput,
                questions: remoteQuestion(checkpoint.question),
                subagent: false,
                canAnswer: input.key.startsWith("spawn"),
                archiveHint: input.key.startsWith("spawn"),
              }),
          },
          context
        )
        const asked = checkpoint.question
          ? [...(checkpoint.asked ?? []), checkpoint.question.id].slice(-20)
          : undefined
        await runtime.commit(
          () =>
            asked
              ? { status: "running", checkpoint: { phase: "wait", asked } }
              : {
                  status: "terminal",
                  outcome: { status: "completed", result: null },
                },
          context
        )
      },
    },
    abort: async (_task, runtime, context) => {
      await runtime.commit(
        () => ({
          status: "terminal",
          outcome: { status: "aborted", reason: "cancelled" },
        }),
        context
      )
    },
  })
}

export function createAgentsExtension(host: HostBridge) {
  const ReportTask = createReportTask(host)
  const RemoteReportTask = createRemoteReportTask(host)

  const scheduleRemoteReport = async (
    api: ToolExecutionApi,
    input: RemoteReportInput,
    context: Context
  ) => {
    if (await api.memo<boolean>("report", context)) return
    await api.commit(async (tx) => {
      await tx.createTask(RemoteReportTask, input, {
        ownership: { kind: "conversation" },
        conversationId: api.conversationId,
        background: true,
      })
    }, context)
    await api.memo("report", true, context)
  }

  const callRequestId = (api: ToolExecutionApi) =>
    `${String(api.conversationId)}:${api.callId}`

  const resolveRemote = (
    services: HostServices,
    machine: string | undefined,
    id?: string
  ) => {
    try {
      return { target: remoteTarget(services, machine, id) }
    } catch (error) {
      return {
        error: errorResult(
          error instanceof Error ? error.message : String(error)
        ),
      }
    }
  }

  const requireAgent = (services: HostServices, value: string) => {
    const id = services.agents.current(normalizeAgentId(value))
    if (!id || !services.agents.has(id))
      throw new Error(`Unknown agent: ${value}`)
    return id
  }

  const scheduleReport = async (
    api: ToolExecutionApi,
    input: ReportInput,
    context: Context
  ) => {
    if (await api.memo<boolean>("report", context)) return
    await api.commit(async (tx) => {
      await tx.createTask(ReportTask, input, {
        ownership: { kind: "conversation" },
        conversationId: api.conversationId,
        background: true,
      })
    }, context)
    await api.memo("report", true, context)
  }

  const spawnTool = defineTool({
    name: "spawn_subagent",
    executionMode: "sequential",
    description: [
      "Start a subagent: a full agent with its own context that works on `goal`. Write goal as a complete brief: the subagent does not see this conversation. Use it to split independent work or for a fresh review.",
      "It works in the background: its messages (done or a question) come in your follow-up queue after your turn, so do independent work, then end your turn. You resume automatically when a message arrives. Do not poll. A subagent that waits on a timer, a watch, or a job sends nothing until it is done or asks.",
      "Without worktree, it works in your directory on the same files. worktree: true gives it its own git branch and worktree, for parallel edits.",
      PROFILE_GUIDE,
      "It has no ask_user or spawn_subagent unless you add them. Its bash refuses git push to main, sudo, and deny_commands. Smith refuses a goal that changes files with a profile that cannot; force: true skips this check.",
    ].join(" "),
    parameters: Type.Object({
      goal: Type.String(),
      name: Type.Optional(Type.String()),
      cwd: Type.Optional(Type.String()),
      model: Type.Optional(
        Type.String({ description: "provider/modelId, or a model id" })
      ),
      thinking: Type.Optional(Type.String()),
      profile: Type.Optional(
        Type.String({
          description: "Tool profile (see above), or a profile of the user",
        })
      ),
      add: Type.Optional(
        Type.Array(Type.String(), {
          description: "Tools to give",
        })
      ),
      remove: Type.Optional(
        Type.Array(Type.String(), { description: "Tools to take away" })
      ),
      deny_commands: Type.Optional(
        Type.Array(Type.String(), {
          description:
            "Commands that its bash refuses, by first words, e.g. `npm publish`",
        })
      ),
      worktree: Type.Optional(
        Type.Union([
          Type.Boolean(),
          Type.Object({
            branch: Type.Optional(Type.String()),
            base: Type.Optional(Type.String()),
          }),
        ])
      ),
      force: Type.Optional(
        Type.Boolean({ description: "Skip the goal and tools check" })
      ),
      machine: MACHINE_PARAMETER,
    }),
    replay: "safe",
    async execute(args, api, context) {
      const services = await host.ready(context.abortSignal)
      const parent = agentIdOf(api.conversationId)
      if (!services.agents.has(parent))
        return errorResult("spawn_subagent works only in a Smith agent")
      const remote = resolveRemote(services, args.machine)
      if (remote.error) return remote.error
      if (remote.target) {
        if (args.worktree)
          return errorResult(
            "worktree is not available for an agent on another machine."
          )
        const { connection } = remote.target
        const remoteProfile = args.profile
          ? findProfile(args.profile, services.settings().profiles)
          : undefined
        const refusal =
          !args.force && remoteProfile
            ? spawnRefusal({
                goal: args.goal,
                profile: remoteProfile,
                sandbox: true,
              })
            : undefined
        if (refusal) return errorResult(refusal)
        let created: RemoteAgent
        try {
          created = (await connection.request(
            "POST",
            "/api/machine/agent/spawn",
            {
              body: {
                goal: args.goal,
                ...(args.name ? { name: args.name } : {}),
                ...(args.cwd ? { cwd: args.cwd } : {}),
                ...(args.model ? { model: args.model } : {}),
                ...(args.thinking ? { thinking: args.thinking } : {}),
                ...(args.profile ? { profile: args.profile } : {}),
                requestId: callRequestId(api),
              },
            }
          )) as RemoteAgent
        } catch (error) {
          return errorResult(
            `Could not start the agent on ${connection.profile.label}: ${error instanceof Error ? error.message : String(error)}`
          )
        }
        const name = remoteName(connection, created.agentId)
        const title = args.name ?? created.title ?? args.goal.slice(0, 60)
        services.messages?.note({
          from: parent,
          to: `${connection.profile.id}:${created.agentId}`,
          text: args.goal,
        })
        const details = {
          agentId: created.agentId,
          machine: connection.profile.id,
          machineLabel: connection.profile.label,
          title,
        }
        await scheduleRemoteReport(
          api,
          {
            parent: Number(api.conversationId),
            machine: connection.profile.id,
            child: created.agentId,
            childTitle: title,
            key: `spawn-${api.callId}`,
          },
          context
        )
        return textResult(
          `Started agent ${name} in ${created.cwd} on ${connection.profile.label}. Its answer comes to you as a message when it finishes. Use agents (read, stop, send) with id ${name}.`,
          { details: json({ ...details, status: "running" }) }
        )
      }
      const parentMeta = services.agents.meta(parent)
      const settings = services.settings()
      let subagent = services.agents
        .list({ parent })
        .find(
          (agent) => services.agents.meta(agent.id).spawnedByCall === api.callId
        )?.id
      const profile = findProfile(args.profile, settings.profiles)
      const limits: ToolLimits = {
        ...(nameList(args.add) ? { add: nameList(args.add) } : {}),
        ...(nameList(args.remove) ? { remove: nameList(args.remove) } : {}),
        ...(nameList(args.deny_commands)
          ? { denyCommands: nameList(args.deny_commands) }
          : {}),
      }
      if (!subagent) {
        if (args.profile && !profile)
          return errorResult(
            `Unknown profile: ${args.profile}. Profiles: ${allProfiles(
              settings.profiles
            )
              .map((profile) => profile.name)
              .join(", ")}.`
          )
        if (!args.force) {
          const refusal = spawnRefusal({
            goal: args.goal,
            profile,
            limits,
            sandbox: profile?.bash ? await sandboxAvailable() : true,
          })
          if (refusal) return errorResult(refusal)
        }
        if ((parentMeta.depth ?? 0) >= settings.maxSubagentDepth)
          return errorResult(
            `Subagents may nest only ${settings.maxSubagentDepth} levels deep.`
          )
        const live = services.agents
          .list({ parent })
          .filter((agent) => agent.busy).length
        if (live >= settings.maxSubagents)
          return errorResult(
            `This agent already has ${live} running subagents. End your turn to resume on a report, or stop one.`
          )
        const agentState = await api.snapshot(
          AgentDoc,
          api.conversationId,
          context
        )
        const requested = parseModel(args.model)
        let model = agentState?.model as
          | { provider: string; modelId: string }
          | undefined
        if (typeof requested === "object") model = requested
        else if (typeof requested === "string") {
          const match = services.agents
            .availableModels()
            .find((candidate) => candidate.id === requested)
          if (!match?.provider)
            return errorResult(`Unknown model: ${requested}`)
          model = { provider: match.provider, modelId: match.id }
        }
        let cwd = args.cwd?.trim() || parentMeta.cwd
        const group = projectOf(parentMeta)
        let worktree:
          | {
              repoRoot: string
              path: string
              branch: string
              createdBranch?: boolean
            }
          | undefined
        if (args.worktree && !services.privateFolders?.owns(cwd)) {
          const options = typeof args.worktree === "object" ? args.worktree : {}
          try {
            const created = await createWorktree(cwd, {
              dataDir: services.dataDir,
              copy: settings.worktreeCopy,
              name: args.name ?? args.goal.slice(0, 40),
              ...(options.branch ? { branch: options.branch } : {}),
              ...(options.base ? { base: options.base } : {}),
            })
            worktree = {
              repoRoot: created.repoRoot,
              path: created.path,
              branch: created.branch,
              createdBranch: created.createdBranch,
            }
            cwd = created.cwd
          } catch (error) {
            return errorResult(
              `Could not create the worktree: ${error instanceof Error ? error.message : String(error)}`
            )
          }
        }
        subagent = await services.agents
          .create(cwd, {
            parent,
            spawnedByCall: api.callId,
            ...(model ? { model } : {}),
            ...(args.thinking ? { thinkingLevel: args.thinking } : {}),
            ...(args.profile ? { profile: profile?.name ?? args.profile } : {}),
            limits,
            ...(args.name ? { name: args.name } : {}),
            ...(group ? { group } : {}),
            ...(worktree
              ? {
                  worktree: {
                    repoRoot: worktree.repoRoot,
                    path: worktree.path,
                    branch: worktree.branch,
                  },
                }
              : {}),
          })
          .catch(async (error: unknown) => {
            if (worktree) await discardWorktree(worktree)
            throw error
          })
      }
      await api.details({ agentId: subagent, status: "running" }, context)
      await services.agents.prompt(subagent, {
        message: args.goal,
        images: [],
        requestId: `spawn:${api.callId}`,
      })
      services.messages?.note({ from: parent, to: subagent, text: args.goal })
      const meta = services.agents.meta(subagent)
      const title = args.name ?? meta.name ?? args.goal.slice(0, 60)
      const where = meta.worktree
        ? `in worktree ${meta.worktree.path} (branch ${meta.worktree.branch})`
        : `in ${meta.cwd}`
      const missing = missingToolsText(
        toolAccess(findProfile(meta.profile, settings.profiles), meta.limits)
      )
      const cannot = missing ? ` ${missing}.` : ""
      await scheduleReport(
        api,
        {
          parent: Number(api.conversationId),
          child: subagent,
          childTitle: title,
          key: `spawn-${api.callId}`,
          request: `spawn:${api.callId}`,
        },
        context
      )
      return textResult(
        `Started subagent ${subagent} ${where}.${cannot} Its answer comes to you as a message when it finishes. Use agents (read, stop, send) with id ${subagent}.`,
        {
          details: json({
            agentId: subagent,
            title,
            status: "running",
            ...(meta.worktree ? { worktree: meta.worktree } : {}),
          }),
        }
      )
    },
  })

  type AgentsArgs = {
    action: string
    id?: string | undefined
    ids?: string[] | undefined
    scope?: string | undefined
    last?: number | undefined
    include_tools?: boolean | undefined
    message?: string | undefined
    mode?: "followUp" | "steer" | undefined
    noReply?: boolean | undefined
    add?: string[] | undefined
    remove?: string[] | undefined
    machine?: string | undefined
    query?: string | undefined
    entry?: number | undefined
    item?: string | undefined
    position?: number | undefined
  }

  const sendMessage = async (
    args: AgentsArgs,
    api: ToolExecutionApi,
    context: Context
  ) => {
    const services = await host.ready(context.abortSignal)
    if (!args.id || args.message === undefined)
      return errorResult("send needs id and message.")
    const message = args.message
    const noticeNote = args.noReply ? NO_REPLY_NOTE : ""
    const remote = resolveRemote(services, args.machine, args.id)
    if ((args.add?.length || args.remove?.length) && remote.target)
      return errorResult(
        "add and remove work only for a subagent on this machine."
      )
    if (remote.error) return remote.error
    if (remote.target?.id) {
      const { connection, id } = remote.target
      const name = remoteName(connection, id)
      const from = agentIdOf(api.conversationId)
      let sent: RemoteAgent & { answered?: boolean }
      try {
        sent = (await connection.request("POST", "/api/machine/agent/prompt", {
          body: {
            id,
            message: `[Message from agent ${from} on the hub${noticeNote}] ${message}`,
            mode: args.mode ?? "followUp",
            requestId: callRequestId(api),
            fromAgent: true,
            ...(args.noReply
              ? {}
              : { answersAs: services.agents.familyIds(from) }),
          },
        })) as RemoteAgent & { answered?: boolean }
      } catch (error) {
        return errorResult(
          error instanceof Error ? error.message : String(error)
        )
      }
      services.messages?.note({
        from,
        to: `${connection.profile.id}:${id}`,
        text: message,
      })
      if (args.noReply)
        return textResult(
          `Delivered to agent ${name}. Its answer stays in its own conversation.`,
          {
            details: {
              agentId: id,
              machine: connection.profile.id,
              title: sent.title,
            },
          }
        )
      await scheduleRemoteReport(
        api,
        {
          parent: Number(api.conversationId),
          machine: connection.profile.id,
          child: id,
          childTitle: sent.title,
          key: `send-${api.callId}`,
        },
        context
      )
      return textResult(
        `Sent to agent ${name}.${questionNote(sent, sent.needsInput)} Its answer comes to you as a message.`,
        {
          details: {
            agentId: id,
            machine: connection.profile.id,
            title: sent.title,
          },
        }
      )
    }
    let target: string
    try {
      target = requireAgent(services, args.id)
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : String(error))
    }
    if (target === agentIdOf(api.conversationId))
      return errorResult("An agent cannot send a message to itself.")
    const from = agentIdOf(api.conversationId)
    const toParent =
      services.agents.has(from) && services.agents.meta(from).parent === target
    let granted = ""
    if (args.add?.length || args.remove?.length) {
      if (services.agents.meta(target).parent !== from)
        return errorResult("add and remove work only for your own subagents.")
      await services.agents.changeLimits(target, {
        ...(nameList(args.add) ? { add: nameList(args.add) } : {}),
        ...(nameList(args.remove) ? { remove: nameList(args.remove) } : {}),
      })
      granted = [
        args.add?.length ? `You now have: ${args.add.join(", ")}.` : "",
        args.remove?.length
          ? `You no longer have: ${args.remove.join(", ")}.`
          : "",
      ]
        .filter(Boolean)
        .join(" ")
    }
    if (toParent) {
      await services.agents.followUp(
        target,
        reportMessage({
          name: from,
          title: services.agents.meta(from).name ?? from,
          answer: message,
          needsInput: false,
          subagent: true,
        }),
        `send:${api.callId}`,
        from
      )
      services.messages?.note({ from, to: target, text: message })
      return textResult(
        `Sent to your parent agent ${target}. It gets the message in its follow-up queue. Keep working: its answer, if any, comes as a message.`,
        { details: { agentId: target } }
      )
    }
    const sent = await services.agents.prompt(target, {
      message: `[Message from agent ${from}${noticeNote}] ${granted ? `${granted} ` : ""}${message}`,
      images: [],
      streamingBehavior: args.mode ?? "followUp",
      requestId: `send:${api.callId}`,
      from,
      fromAgent: true,
      answersQuestion:
        !args.noReply && services.agents.meta(target).parent === from,
    })
    services.messages?.note({ from, to: target, text: message })
    const summary = services.agents.list({}).find((item) => item.id === target)
    const answered = questionNote(sent, summary?.needsInput)
    const title = summary?.title ?? target
    if (args.noReply)
      return textResult(
        `Delivered to agent ${target}.${answered} Its answer stays in its own conversation.`,
        { details: { agentId: target, title } }
      )
    await scheduleReport(
      api,
      {
        parent: Number(api.conversationId),
        child: target,
        childTitle: title,
        key: `send-${api.callId}`,
        request: `send:${api.callId}`,
      },
      context
    )
    return textResult(
      `Sent to agent ${target}.${answered} Its answer comes to you as a message.`,
      { details: { agentId: target, title } }
    )
  }

  const readAgent = async (
    args: AgentsArgs,
    api: ToolExecutionApi,
    context: Context
  ) => {
    const services = await host.ready(context.abortSignal)
    const value = args.id ?? args.ids?.[0]
    if (!value && args.entry === undefined) return errorResult("read needs id.")
    const last = Math.min(50, Math.max(1, args.last ?? 6))
    const remote = resolveRemote(services, args.machine, value)
    if (remote.error) return remote.error
    if (args.entry !== undefined)
      return readAround(services, remote.target?.connection, args.entry, last)
    if (!value) return errorResult("read needs id.")
    if (remote.target?.id) {
      const { connection, id } = remote.target
      try {
        const result = (await connection.request(
          "GET",
          `/api/machine/agent/read?id=${encodeURIComponent(id)}&last=${last}${args.include_tools ? "&includeTools=1" : ""}&reader=${services.agents.familyIds(agentIdOf(api.conversationId)).join(",")}`
        )) as RemoteAgent & {
          text: string
          answerKeys?: string[]
          canAnswer?: boolean
        }
        const keys = [...(result.answerKeys ?? [])]
        if (result.needsInput && result.question)
          keys.push(`q${result.question.id}`)
        await markDelivered(
          services.agents,
          api,
          keys.map((key) => ({ agent: `${connection.profile.id}:${id}`, key })),
          context
        )
        return textResult(
          [
            `Agent ${remoteName(connection, id)}: ${result.title} (${result.busy ? "working" : "idle"}${result.needsInput ? ", waiting for the user" : ""})`,
            `Machine: ${connection.profile.label}. Directory: ${result.cwd}${result.worktree ? ` (worktree, branch ${result.worktree.branch})` : ""}`,
            ...(result.running ?? []).map((line) => `Now: ${line}`),
            "",
            clip(result.text || "(no messages)", READ_LIMIT),
            ...(result.needsInput && result.question
              ? [
                  "",
                  openQuestionBlock(
                    remoteName(connection, id),
                    remoteQuestion(result.question),
                    result.canAnswer !== false
                  ),
                ]
              : []),
          ].join("\n")
        )
      } catch (error) {
        return errorResult(
          error instanceof Error ? error.message : String(error)
        )
      }
    }
    let target: string
    try {
      target = requireAgent(services, value)
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : String(error))
    }
    const summary = services.agents.list({}).find((item) => item.id === target)
    const transcript = await transcriptText(
      services.harness,
      conversationOf(target),
      { last, includeTools: Boolean(args.include_tools) },
      context
    )
    const meta = services.agents.meta(target)
    const running = runningToolLines(services.agents, target)
    const questions = await openQuestions(
      services.harness,
      conversationOf(target),
      context
    )
    const asks =
      services.agents.isBusy(target) || summary?.needsInput ? questions : []
    const keys = [
      ...(transcript?.answerKeys ?? []),
      ...asks.flatMap((question) => (question.id ? [`q${question.id}`] : [])),
    ]
    await markDelivered(
      services.agents,
      api,
      keys.map((key) => ({ agent: target, key })),
      context
    )
    return textResult(
      [
        `Agent ${target}: ${summary?.title ?? ""} (${summary?.busy ? "working" : "idle"}${summary?.needsInput || asks.length > 0 ? ", waiting for the user" : ""})`,
        `Directory: ${meta.cwd}${meta.worktree ? ` (worktree, branch ${meta.worktree.branch})` : ""}`,
        ...running.map((line) => `Now: ${line}`),
        "",
        clip(transcript?.text || "(no messages)", READ_LIMIT),
        ...(asks.length > 0
          ? [
              "",
              openQuestionBlock(
                target,
                asks,
                meta.parent === agentIdOf(api.conversationId)
              ),
            ]
          : []),
      ].join("\n")
    )
  }

  const readAround = async (
    services: HostServices,
    connection: RemoteConnection | undefined,
    entry: number,
    count: number
  ) => {
    try {
      const result = connection
        ? ((await connection.request(
            "GET",
            `/api/machine/agent/around?entry=${entry}&count=${count}`
          )) as AroundResult)
        : services.search?.around(entry, count)
      if (!result) return errorResult("Search is not available.")
      const name = connection
        ? remoteName(connection, result.agentId)
        : result.agentId
      return textResult(
        [
          `Agent ${name}: ${result.title}, around entry ${entry}`,
          "",
          clip(aroundText(result.entries, entry) || "(no messages)", 40_000),
        ].join("\n")
      )
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : String(error))
    }
  }

  const searchAgents = async (
    args: AgentsArgs,
    api: ToolExecutionApi,
    context: Context
  ) => {
    const services = await host.ready(context.abortSignal)
    const query = args.query?.trim()
    if (!query) return errorResult("search needs query.")
    const remote = resolveRemote(services, args.machine)
    if (remote.error) return remote.error
    try {
      if (remote.target) {
        const { connection } = remote.target
        const result = (await connection.request(
          "GET",
          `/api/machine/agent/search?q=${encodeURIComponent(query)}`
        )) as AgentSearchResult
        return textResult(
          formatSearchResult(query, result, (id) => remoteName(connection, id))
        )
      }
      if (!services.search) return errorResult("Search is not available.")
      const self = agentIdOf(api.conversationId)
      const meta = services.agents.has(self)
        ? services.agents.meta(self)
        : undefined
      const result = await services.search.search({
        query,
        exclude: self,
        ...(args.scope === "project" && meta
          ? { project: projectOf(meta) }
          : {}),
      })
      return textResult(formatSearchResult(query, result))
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : String(error))
    }
  }

  const listAgents = async (
    args: AgentsArgs,
    api: ToolExecutionApi,
    context: Context
  ) => {
    const services = await host.ready(context.abortSignal)
    const remote = resolveRemote(services, args.machine)
    if (remote.error) return remote.error
    if (remote.target) {
      const { connection } = remote.target
      try {
        if (args.scope === "archived") {
          const archived = (await connection.request(
            "GET",
            "/api/machine/agents/archived"
          )) as {
            agents: Array<{ id: string; title: string; cwd: string }>
          }
          if (archived.agents.length === 0)
            return textResult(
              `No archived agents on ${connection.profile.label}.`
            )
          return textResult(
            archived.agents
              .map(
                (item) =>
                  `${remoteName(connection, item.id)} — ${item.title} [archived]\n  ${item.cwd}`
              )
              .join("\n")
          )
        }
        const result = (await connection.request(
          "GET",
          "/api/machine/agents"
        )) as {
          agents: Array<{
            id: string
            title: string
            cwd: string
            busy: boolean
            needsInput: boolean
            unread?: boolean
            lastMessagePreview?: string
            waiting?: string
            running?: string[]
          }>
        }
        if (result.agents.length === 0)
          return textResult(`No agents on ${connection.profile.label}.`)
        return textResult(
          result.agents
            .map(
              (item) =>
                `${remoteName(connection, item.id)} — ${item.title} [${status(item)}]\n  ${item.cwd}${(item.running ?? []).map((line) => `\n  now: ${line}`).join("")}${item.lastMessagePreview ? `\n  last: ${item.lastMessagePreview}` : ""}`
            )
            .join("\n")
        )
      } catch (error) {
        return errorResult(
          error instanceof Error ? error.message : String(error)
        )
      }
    }
    const self = agentIdOf(api.conversationId)
    const scope = args.scope ?? "subagents"
    if (scope === "archived") {
      const archived = services.agents.archivedAgents().slice(0, 50)
      if (archived.length === 0) return textResult("No archived agents.")
      return textResult(
        archived
          .map(
            (item) =>
              `${item.id} — ${item.title} [archived${item.archivedAt ? ` ${item.archivedAt}` : ""}]\n  ${item.cwd}`
          )
          .join("\n")
      )
    }
    const meta = services.agents.has(self)
      ? services.agents.meta(self)
      : undefined
    const items = services.agents
      .list(
        scope === "subagents"
          ? { parent: self }
          : scope === "project" && meta
            ? { project: projectOf(meta) }
            : {}
      )
      .slice(0, 50)
    if (items.length === 0) return textResult(`No agents (${scope}).`)
    return textResult(
      items
        .map(
          (item) =>
            `${item.id}${item.id === self ? " (you)" : ""} — ${item.title} [${status(item)}]${item.parent ? ` subagent of ${item.parent}` : ""}${item.worktreeBranch ? ` branch ${item.worktreeBranch}` : ""}\n  ${item.cwd}${
              item.id === self
                ? ""
                : runningToolLines(services.agents, item.id)
                    .map((line) => `\n  now: ${line}`)
                    .join("")
            }${item.lastMessagePreview ? `\n  last: ${item.lastMessagePreview}` : ""}`
        )
        .join("\n")
    )
  }

  const stopAgents = async (
    services: HostServices,
    ids: string[],
    args: AgentsArgs,
    api: ToolExecutionApi
  ) =>
    forEachAgent(
      services,
      ids,
      args.machine,
      async (id) => {
        if (id === agentIdOf(api.conversationId))
          throw new Error("An agent cannot stop itself this way.")
        await services.agents.abort(id)
        return `Stopped agent ${id}.`
      },
      async (connection, id) => {
        await connection.request("POST", "/api/machine/agent/stop", {
          body: { id },
        })
        return `Stopped agent ${remoteName(connection, id)}.`
      }
    )

  const forEachAgent = async (
    services: HostServices,
    ids: string[],
    machine: string | undefined,
    local: (id: string) => string | Promise<string>,
    remote: (connection: RemoteConnection, id: string) => Promise<string>
  ) => {
    const lines: string[] = []
    let failed = 0
    for (const value of ids) {
      try {
        const target = remoteTarget(services, machine, value)
        if (target) {
          if (!target.id) throw new Error(`Unknown agent: ${value}`)
          lines.push(await remote(target.connection, target.id))
        } else lines.push(await local(requireAgent(services, value)))
      } catch (error) {
        failed += 1
        lines.push(
          `${value}: ${error instanceof Error ? error.message : String(error)}`
        )
      }
    }
    const text = lines.join("\n")
    return failed === ids.length ? errorResult(text) : textResult(text)
  }

  const markAgents = (
    services: HostServices,
    ids: string[],
    args: AgentsArgs,
    unread: boolean
  ) => {
    const word = unread ? "unread" : "read"
    return forEachAgent(
      services,
      ids,
      args.machine,
      (id) => {
        services.agents.setRead(id, !unread)
        return `Marked ${id} ${word}.`
      },
      async (connection, id) => {
        await connection.request("POST", "/api/machine/agent/read-state", {
          body: { id, unread },
        })
        return `Marked ${remoteName(connection, id)} ${word}.`
      }
    )
  }

  const archiveAgents = (
    services: HostServices,
    ids: string[],
    args: AgentsArgs,
    api: ToolExecutionApi,
    restore: boolean
  ) => {
    const self = agentIdOf(api.conversationId)
    return forEachAgent(
      services,
      ids,
      args.machine,
      async (id) => {
        if (restore) {
          services.agents.restore(id)
          return `Restored ${id}.`
        }
        if (id === self) throw new Error("An agent cannot archive itself.")
        if (
          services.agents.has(self) &&
          id === services.agents.meta(self).parent
        )
          throw new Error("An agent cannot archive its parent.")
        services.agents.archive(id)
        await services.agents.withdrawReports(self, (request) =>
          request.startsWith(reportRequest(id, ""))
        )
        return `Archived ${id}.`
      },
      async (connection, id) => {
        await connection.request("POST", "/api/machine/agent/archive", {
          body: { id, restore },
        })
        if (!restore)
          await services.agents.withdrawReports(self, (request) =>
            request.startsWith(
              reportRequest(`${connection.profile.id}:${id}`, "")
            )
          )
        return `${restore ? "Restored" : "Archived"} ${remoteName(connection, id)}.`
      }
    )
  }

  const isSubagentOf = (
    services: HostServices,
    id: string,
    ancestor: string
  ) => {
    let current = id
    for (let depth = 0; depth < 32; depth += 1) {
      if (!services.agents.has(current)) return false
      const parent = services.agents.meta(current).parent
      if (!parent) return false
      if (parent === ancestor) return true
      current = parent
    }
    return false
  }

  const senderName = (
    services: HostServices,
    from: string | undefined,
    self: string
  ) => {
    if (!from) return "an unknown sender"
    if (from === "user") return "the user"
    if (from === "external") return "the smith CLI, MCP, or a hub"
    if (from === "smith") return "Smith (a notice)"
    if (from === self) return `you (${from})`
    const name = services.agents.has(from)
      ? services.agents.meta(from).name
      : undefined
    return `agent ${from}${name ? ` (${name})` : ""}`
  }

  const queuedText = (item: QueuedItem, limit: number) => {
    const text = item.text.replace(/\s+/g, " ").trim()
    const images = item.images
      ? ` [${item.images} image${item.images === 1 ? "" : "s"}]`
      : ""
    if (!text) return `(no text)${images}`
    return text.length > limit
      ? `${text.slice(0, limit)}… (${text.length - limit} more characters)${images}`
      : `${text}${images}`
  }

  const queueTarget = (
    services: HostServices,
    args: AgentsArgs,
    api: ToolExecutionApi,
    action: string
  ) => {
    const value = args.id ?? args.ids?.[0]
    if (!value) return { error: errorResult(`${action} needs id.`) }
    const remote = resolveRemote(services, args.machine, value)
    if (remote.error) return { error: remote.error }
    if (remote.target)
      return {
        error: errorResult(`${action} works only for agents on this machine.`),
      }
    let target: string
    try {
      target = requireAgent(services, value)
    } catch (error) {
      return {
        error: errorResult(
          error instanceof Error ? error.message : String(error)
        ),
      }
    }
    const self = agentIdOf(api.conversationId)
    return { target, self, all: isSubagentOf(services, target, self) }
  }

  const showQueue = async (
    args: AgentsArgs,
    api: ToolExecutionApi,
    context: Context
  ) => {
    const services = await host.ready(context.abortSignal)
    const prepared = queueTarget(services, args, api, "queue")
    if (prepared.error) return prepared.error
    const { target, self, all } = prepared
    const items = await services.agents.queue(target)
    const visible = all ? items : items.filter((item) => item.from === self)
    const hidden = items.length - visible.length
    const lines = visible.map((item) =>
      [
        `${items.indexOf(item) + 1}. ${item.itemId} from ${senderName(services, item.from, self)}`,
        item.at ? `, queued ${new Date(item.at).toISOString()}` : "",
        item.mode === "steer" ? ", steer" : "",
        item.held ? ", held (the queue is paused)" : "",
        `\n   ${queuedText(item, 300)}`,
      ].join("")
    )
    const head =
      items.length === 0
        ? `The queue of ${target} is empty.`
        : all
          ? `${items.length} item${items.length === 1 ? "" : "s"} wait in the queue of ${target}, in order:`
          : visible.length === 0
            ? `None of the ${items.length} items in the queue of ${target} is yours. ${target} is not your subagent, so you see only your own messages.`
            : `Your messages in the queue of ${target}, in order (${hidden} other item${hidden === 1 ? "" : "s"} not shown: ${target} is not your subagent):`
    return textResult([head, ...lines].join("\n"), {
      details: {
        agentId: target,
        items: visible.map((item) => ({
          itemId: item.itemId,
          ...(item.from ? { from: item.from } : {}),
          text: queuedText(item, 120),
        })),
        ...(hidden ? { hidden } : {}),
      },
    })
  }

  const unsendItem = async (
    args: AgentsArgs,
    api: ToolExecutionApi,
    context: Context
  ) => {
    const done = await api.memo<{ text: string; details: JsonObject }>(
      "unsend",
      context
    )
    if (done) return textResult(done.text, { details: done.details })
    const services = await host.ready(context.abortSignal)
    const prepared = queueTarget(services, args, api, "unsend")
    if (prepared.error) return prepared.error
    const { target, self, all } = prepared
    const itemId = args.item?.trim()
    if (!itemId)
      return errorResult(
        "unsend needs id and item: an item ID from the queue action."
      )
    const item = (await services.agents.queue(target)).find(
      (entry) => entry.itemId === itemId
    )
    if (!item)
      return errorResult(
        `${itemId} is not in the queue of ${target} now: the agent already got it, or it was removed. Use the queue action to see what waits.`
      )
    const sender = senderName(services, item.from, self)
    if (!all && item.from !== self)
      return errorResult(
        `You may not remove ${itemId}: it is from ${sender}, and ${target} is not your subagent. From the queue of another agent, you may remove only your own messages.`
      )
    try {
      await services.agents.unqueue(target, itemId)
    } catch (error) {
      return errorResult(
        `Could not remove ${itemId} from the queue of ${target}: ${error instanceof Error ? error.message : String(error)}. The agent probably got it already.`
      )
    }
    const firstLine =
      item.text
        .split("\n")
        .map((line) => line.trim())
        .find(Boolean) ?? "(no text)"
    if (item.from === "user")
      services.events.push(
        {
          type: "extension_ui_request",
          id: randomUUID(),
          method: "notify",
          notifyType: "warning",
          message: `${self} removed your queued message: ${clip(firstLine, 120)}`,
        },
        { agentId: target }
      )
    const result = {
      text: `Removed ${itemId} (from ${sender}) from the queue of ${target}. The agent does not get it. Its text:\n${clip(item.text || "(no text)", 2000)}`,
      details: {
        agentId: target,
        itemId,
        ...(item.from ? { from: item.from } : {}),
        removed: queuedText(item, 200),
      },
    }
    await api.memo("unsend", result, context)
    return textResult(result.text, { details: result.details })
  }

  const editQueue = async (
    args: AgentsArgs,
    api: ToolExecutionApi,
    context: Context,
    action: "edit" | "move"
  ) => {
    const done = await api.memo<{ text: string; details: JsonObject }>(
      action,
      context
    )
    if (done) return textResult(done.text, { details: done.details })
    const services = await host.ready(context.abortSignal)
    const prepared = queueTarget(services, args, api, action)
    if (prepared.error) return prepared.error
    const { target, self, all } = prepared
    const itemId = args.item?.trim()
    if (!itemId)
      return errorResult(
        `${action} needs id and item: an item ID from the queue action.`
      )
    const items = await services.agents.queue(target)
    const item = items.find((entry) => entry.itemId === itemId)
    if (!item)
      return errorResult(
        `${itemId} is not in the queue of ${target} now: the agent already got it, or it was removed. Use the queue action to see what waits.`
      )
    const sender = senderName(services, item.from, self)
    if (!all && item.from !== self)
      return errorResult(
        `You may not ${action} ${itemId}: it is from ${sender}, and ${target} is not your subagent. In the queue of another agent, you may change only your own messages.`
      )
    let order = items
    const edits: PendingEdit[] = []
    if (action === "move") {
      if (!all)
        return errorResult(
          `move works only in the queues of your subagents: it changes the place of other senders' messages too. Use unsend and send instead.`
        )
      const position = Math.round(Number(args.position))
      if (!Number.isFinite(position) || position < 1)
        return errorResult("move needs position: 1 is the first place.")
      const rest = items.filter((entry) => entry !== item)
      const index = Math.min(position, items.length) - 1
      order = [...rest.slice(0, index), item, ...rest.slice(index)]
    } else if (args.message === undefined && !args.mode)
      return errorResult("edit needs message (the new text), mode, or both.")
    for (const entry of order) {
      const changed = action === "edit" && entry === item
      edits.push({
        pendingId: entry.itemId,
        ...(changed && args.message !== undefined
          ? { text: args.message }
          : {}),
        ...(changed && args.mode ? { streamingBehavior: args.mode } : {}),
      })
    }
    try {
      const { missed } = await services.agents.requeue(target, edits)
      if (missed > 0 && action === "edit")
        return errorResult(
          `Could not ${action} ${itemId}: the agent got it (or another item) while the queue changed. Use the queue action to see what waits.`
        )
    } catch (error) {
      return errorResult(
        `Could not ${action} ${itemId} in the queue of ${target}: ${error instanceof Error ? error.message : String(error)}.`
      )
    }
    if (item.from === "user")
      services.events.push(
        {
          type: "extension_ui_request",
          id: randomUUID(),
          method: "notify",
          notifyType: "warning",
          message: `${self} ${action === "edit" ? "edited" : "moved"} your queued message.`,
        },
        { agentId: target }
      )
    const after = await services.agents.queue(target)
    const visible = all ? after : after.filter((entry) => entry.from === self)
    const lines = visible.map(
      (entry) =>
        `${after.indexOf(entry) + 1}. ${entry.itemId} from ${senderName(services, entry.from, self)}${entry.mode === "steer" ? ", steer" : ""}\n   ${queuedText(entry, 200)}`
    )
    const result = {
      text: [
        `${action === "edit" ? "Edited" : "Moved"} ${itemId} (from ${sender}) in the queue of ${target}. The items have new IDs now:`,
        ...lines,
      ].join("\n"),
      details: {
        agentId: target,
        itemId,
        items: visible.map((entry) => ({
          itemId: entry.itemId,
          ...(entry.from ? { from: entry.from } : {}),
          text: queuedText(entry, 120),
        })),
      },
    }
    await api.memo(action, result, context)
    return textResult(result.text, { details: result.details })
  }

  const AGENT_ACTIONS = [
    "list",
    "search",
    "read",
    "send",
    "queue",
    "unsend",
    "edit",
    "move",
    "stop",
    "archive",
    "restore",
    "mark_read",
    "mark_unread",
  ] as const

  const agentsTool = defineTool({
    name: "agents",
    description: [
      "Look at, message, and manage other agents. Actions:",
      "list (scope: subagents (default), project, all, archived);",
      "search (the messages of all agents, also archived, that match query; scope project: this project only; use it before work that may be done already);",
      "read (the last messages of id; last (default 6), include_tools; entry: the messages around a search hit);",
      "send (message to id: your subagent, your parent, or another agent. mode followUp (default): after its current work; steer: into its current work at its next tool call, and you cannot take it back. Replies come as messages. Finish independent work, then end your turn. You resume automatically on a reply; do not poll. noReply: a notice: its answer stays in its own conversation and does not come to you (for agents that are not yours, when you only tell them something). add and remove change your subagent's tools, e.g. add ['ask_user'] answers a request for a tool. Your message answers the open ask_user question of your own subagent, in both modes, but not with noReply; to any other agent that waits for the user, it waits in the queue until the user has answered. A message to your parent always goes into its follow-up queue);",
      "queue (the messages that wait in the follow-up queue of id, with item IDs: all for your subagents, else only yours);",
      "unsend (take item out of the queue of id before the agent gets it: any item of your subagents, else only yours);",
      "edit (change the message or mode of item in the queue of id; same rule as unsend); move (put item at position in the queue of your subagent id). Edit and move give the items new IDs;",
      "stop (stop the current work of ids, like Esc); archive, restore (hide or show ids in the sidebar; not a busy agent); mark_read, mark_unread.",
      "An answer that read gave you does not come again as a message.",
    ].join(" "),
    parameters: Type.Object({
      action: StringEnum(AGENT_ACTIONS),
      id: Type.Optional(Type.String()),
      ids: Type.Optional(
        Type.Array(
          Type.String({
            description: "Agent IDs; workbox:s12 is on machine workbox",
          })
        )
      ),
      scope: Type.Optional(
        StringEnum(["subagents", "project", "all", "archived"])
      ),
      last: Type.Optional(Type.Number()),
      include_tools: Type.Optional(Type.Boolean()),
      query: Type.Optional(
        Type.String({
          description:
            'search: words that must all match; "a phrase" in quotes',
        })
      ),
      entry: Type.Optional(
        Type.Number({ description: "read: an entry of a search hit" })
      ),
      item: Type.Optional(
        Type.String({
          description:
            "unsend, edit, move: item ID from queue, e.g. pending:12",
        })
      ),
      position: Type.Optional(
        Type.Number({ description: "move: the new place, 1 is first" })
      ),
      message: Type.Optional(
        Type.String({ description: "send: the text; edit: the new text" })
      ),
      mode: Type.Optional(StringEnum(["followUp", "steer"])),
      noReply: Type.Optional(
        Type.Boolean({
          description:
            "send: a notice; the other agent's answer does not come to you",
        })
      ),
      add: Type.Optional(
        Type.Array(Type.String(), {
          description: "send: tools to give your subagent",
        })
      ),
      remove: Type.Optional(
        Type.Array(Type.String(), {
          description: "send: tools to take away from your subagent",
        })
      ),
      machine: MACHINE_PARAMETER,
    }),
    replay: "safe",
    async execute(args, api, context) {
      const action = String(args.action)
      if (action === "list") return listAgents(args, api, context)
      if (action === "search") return searchAgents(args, api, context)
      if (action === "read") return readAgent(args, api, context)
      if (action === "queue") return showQueue(args, api, context)
      if (action === "unsend")
        return (
          deniedAction(host, api.conversationId, "agents.send") ??
          unsendItem(args, api, context)
        )
      if (action === "send")
        return (
          deniedAction(host, api.conversationId, "agents.send") ??
          sendMessage(args, api, context)
        )
      if (action === "edit" || action === "move")
        return (
          deniedAction(host, api.conversationId, "agents.send") ??
          editQueue(args, api, context, action)
        )
      const services = await host.ready(context.abortSignal)
      const ids = args.ids ?? (args.id ? [args.id] : [])
      if (ids.length === 0) return errorResult(`${action} needs ids.`)
      if (action === "stop")
        return (
          deniedAction(host, api.conversationId, "agents.stop") ??
          stopAgents(services, ids, args, api)
        )
      if (action === "archive" || action === "restore")
        return (
          deniedAction(host, api.conversationId, "agents.archive") ??
          archiveAgents(services, ids, args, api, action === "restore")
        )
      if (action === "mark_read" || action === "mark_unread")
        return markAgents(services, ids, args, action === "mark_unread")
      return errorResult(`Unknown action: ${action}`)
    },
  })

  return defineExtension({
    name: "agents",
    tools: [spawnTool, agentsTool],
    tasks: [ReportTask, RemoteReportTask],
  })
}
