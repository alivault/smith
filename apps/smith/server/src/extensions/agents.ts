/**
 * The `agents` extension: agents that start and talk to other agents.
 *
 * `spawn_subagent` makes a subagent: a normal Smith agent with a `parent`
 * link, which the user can open in the web client. It is ownerless, so it
 * outlives the call that made it. Without `wait`, a background
 * `smith.child-report` task waits for the subagent and puts its answer in the
 * parent's follow-up queue. The `agents` tool lists, reads, waits for, and
 * stops agents, and its `send` action sends a message to one. Its `queue`
 * and `unsend` actions show and remove the messages that wait in an agent's
 * follow-up queue: all of them for a subagent, only the caller's own for
 * another agent.
 *
 * Messages from a subagent never steer: they go into the parent's follow-up
 * queue, in arrival order with the user's prompts. Each turn end of a
 * subagent is a question, done, or waiting (it ended on a timer, a watch, or a job; see
 * `subagentMessageKind`). Waiting sends nothing: the agents list action
 * shows it. A subagent has limited tools (see `core/profiles.ts`): the
 * parent picks a profile and adds or removes tools. A subagent asks by
 * ending its turn with a message that starts with `Question:`.
 *
 * Restarts: the tools are replay-safe. A rerun finds the subagent by the call
 * ID stored in its metadata (written in the commit that creates it), and
 * prompts carry request IDs, so nothing is created or sent twice.
 *
 * Machines: on a hub, the tools take an optional `machine` (a label or an
 * ID), or an ID such as `workbox:s12`. They then call the remote server
 * through the hub's SSH connection. An offline machine fails at once. A
 * remote agent cannot call back to the hub.
 */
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
  aroundText,
  formatSearchResult,
  type AgentSearchResult,
  type AroundResult,
} from "../core/agent-search.ts"
import { bashCalls, commandLine, formatDuration } from "../core/bash-calls.ts"
import type { PendingEdit } from "../core/agents.ts"
import type { QueuedItem } from "../core/queue.ts"
import { StringEnum } from "../core/schema.ts"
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
import { JobsDoc } from "./jobs.ts"
import { pendingQuestions, QuestionsDoc, type QuestionsState } from "./ask.ts"
import {
  questionText,
  questionView,
  type QuestionView,
} from "../core/question-text.ts"
import type { OpenQuestion } from "../control/agent-route.ts"
import { TimersDoc } from "./timers.ts"
import { activeReports, waitingLabel } from "./waiting.ts"
import { clip, deniedAction, errorResult, json, textResult } from "./util.ts"
import { visiblePartText } from "../core/narration.ts"
import { STOPPED_ANSWER } from "../control/agent-route.ts"

/** An agent ID from `s123`, `123`, or `smith:s123`. */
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

/**
 * The answer of the newest turn of a conversation: assistant text after its
 * last user input, with the ID of its entry. A turn that was stopped or failed
 * before it answered says so, instead of returning the answer of an earlier
 * turn. With `at`, the answer of the turn that ends at that entry.
 */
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

/** The text of `lastAnswerEntry`. */
export async function lastAnswer(
  harness: Pick<Harness, "conversation">,
  conversationId: ConversationId,
  context: Context,
  at?: EntryId
) {
  return (await lastAnswerEntry(harness, conversationId, context, at))?.text
}

/**
 * The key of one answer of an agent: its entry ID, or a hash of its text
 * when the entry ID is not known (older remote machines).
 */
export function answerKey(answer: string, id?: EntryId | number | string) {
  return id !== undefined
    ? `e${String(id)}`
    : `h${createHash("sha1").update(answer).digest("hex").slice(0, 12)}`
}

/**
 * The answers that an agent has seen of other agents, by agent name:
 * reports, waits, and reads put the answer keys here. A report task does not
 * send an answer that is here, so an answer comes to an agent one time.
 */
export const DeliveredDoc = defineDoc<{ items: Record<string, string[]> }>({
  kind: "smith.delivered",
  checkpointWhen: () => false,
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ items: {} }),
})

const MAX_DELIVERED = 20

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

/** The request ID of the report that sends answer `key` of `agent`. */
function reportRequest(agent: string, key: string) {
  return `report:${agent}:${key}`
}

/**
 * Record that the calling agent saw `key`, an answer of `agent`, and take
 * back a report of that answer that is still in its queue. Returns the
 * `agent:key` of each report that it took back.
 *
 * The mark comes before the withdrawal, and a report task looks at the marks
 * again after it sends (see `sendReport`). So when a tool and a report give
 * the same answer at the same time, one of them always removes the report.
 */
async function markDelivered(
  agents: Pick<HostAgents, "withdrawFollowUp">,
  api: Pick<ToolExecutionApi, "commit" | "conversationId">,
  marks: Array<{ agent: string; key: string }>,
  context: Context
) {
  const withdrawn = new Set<string>()
  if (marks.length === 0) return withdrawn
  await api.commit((tx) => addDelivered(tx, api.conversationId, marks), context)
  const caller = agentIdOf(api.conversationId)
  for (const { agent, key } of marks)
    if (await agents.withdrawFollowUp(caller, reportRequest(agent, key)))
      withdrawn.add(`${agent}:${key}`)
  return withdrawn
}

/**
 * Send a report to `parent`, unless it saw the answer. If a tool showed the
 * answer while the report went out, take the report back.
 */
async function sendReport(
  services: Pick<HostServices, "agents" | "harness">,
  input: {
    parent: string
    agent: string
    key: string | undefined
    fallbackKey: string
    message: () => string
  },
  context: Context
) {
  const { agents, harness } = services
  const watcher = conversationOf(input.parent)
  const seen = () =>
    input.key !== undefined &&
    wasDelivered(harness, watcher, input.agent, input.key, context)
  if (!agents.has(input.parent) || (await seen())) return
  const request = reportRequest(input.agent, input.key ?? input.fallbackKey)
  await agents.followUp(input.parent, input.message(), request, input.agent)
  if (await seen()) await agents.withdrawFollowUp(input.parent, request)
}

/** The agent that a conversation ID names now, after tree navigation. */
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

/** The last messages of an agent as text, for the agents read action. */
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
  for (const entry of view.entries) {
    if (entry.kind === "pi.user") parts.push(`## User\n${entryText(entry)}`)
    else if (entry.kind === "pi.assistant") {
      const text = entryText(entry)
      if (text) parts.push(`## Assistant\n${text}`)
    } else if (entry.kind === "pi.tool-result" && options.includeTools) {
      const message = entry.model?.[0] as { toolName?: string } | undefined
      parts.push(
        `## Tool result (${message?.toolName ?? "tool"})\n${clip(entryText(entry), 2000)}`
      )
    } else if (entry.kind === "pi.compaction") {
      parts.push(`## Summary of earlier work\n${entryText(entry)}`)
    }
  }
  return parts.slice(-Math.max(1, options.last)).join("\n\n")
}

async function waitIdle(
  services: HostServices,
  conversationId: ConversationId,
  context: Context
) {
  const conversation = await services.harness.conversation(
    conversationId,
    context
  )
  await conversation?.waitForIdle(context)
}

/** Wait with a time limit; true when it finished in time. */
async function within(promise: Promise<unknown>, ms: number | undefined) {
  if (!ms) {
    await promise
    return true
  }
  let timer: NodeJS.Timeout | undefined
  const done = await Promise.race([
    promise.then(() => true),
    new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), ms)
    }),
  ])
  if (timer) clearTimeout(timer)
  return done
}

/** True when an answer asks something: a subagent ends its turn with `Question:`. */
export function isQuestion(answer: string, needsInput: boolean) {
  if (needsInput) return true
  const text = answer.trim()
  if (/^(?:[*_#>\s]*)question\b/i.test(text)) return true
  const lastLine = text.split("\n").at(-1)?.trim() ?? ""
  return /\?[*_)\s]*$/.test(lastLine)
}

/**
 * What the end of a subagent's turn means:
 * - `question`: it asks its parent (or waits in `ask_user`).
 * - `waiting`: its turn ended on a timer, a watch, or a job, and it goes on
 *   when that fires.
 *   The parent does not get a message for it.
 * - `done`: the work is finished, or it stopped.
 */
export type SubagentMessageKind = "question" | "done" | "waiting"

export function subagentMessageKind(
  answer: string,
  needsInput: boolean,
  waiting: string | undefined
): SubagentMessageKind {
  if (isQuestion(answer, needsInput)) return "question"
  return waiting ? "waiting" : "done"
}

/**
 * What an agent waits on when its turn ended: pending timers, watches,
 * jobs with `waitOnExit` and outstanding reports from other agents.
 */
export async function waitingOn(
  harness: Pick<Harness, "snapshot" | "commit">,
  conversationId: ConversationId,
  context: Context
) {
  const [jobs, timers, reports] = await Promise.all([
    harness.snapshot(JobsDoc, conversationId, context),
    harness.snapshot(TimersDoc, conversationId, context),
    activeReports(harness, context, conversationId),
  ])
  return waitingLabel(jobs, timers, reports.get(conversationId))
}

/** The open `ask_user` questions of an agent on this machine, oldest first. */
export async function openQuestions(
  harness: Pick<Harness, "snapshot">,
  conversationId: ConversationId,
  context: Context
): Promise<QuestionView[]> {
  const state = await harness.snapshot(QuestionsDoc, conversationId, context)
  return pendingQuestions(state as QuestionsState | undefined).map(questionView)
}

/** The question of a remote agent; an older Smith sends only labels. */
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

/**
 * What another agent does with an open question: answer with a message,
 * but only when the user's instructions give the answer.
 */
export function questionGuidance(name: string) {
  return `Answer it with agents send (id ${name}): your message answers its question. Answer it yourself only when the user's instructions already give the answer. Otherwise ask the user with your own ask_user (the same question and options), then send the answer on. The user can also answer it in Smith.`
}

/** An open question and how to answer it, for agents read and wait. */
function openQuestionBlock(name: string, questions: readonly QuestionView[]) {
  if (questions.length === 0) return ""
  return `${questionText(questions)}\n${questionGuidance(name)}`
}

/**
 * The text of a message from another agent for the follow-up queue,
 * marked as a question or as done.
 */
export function reportMessage(input: {
  /** `s12`, or `workbox:s12` for a remote agent. */
  name: string
  title: string
  answer: string
  needsInput: boolean
  /** Its open `ask_user` questions, when it waits for the user. */
  questions?: readonly QuestionView[]
  subagent: boolean
  /**
   * The end of an agent that the parent started: a done report reminds the
   * parent to archive it.
   */
  archiveHint?: boolean
}) {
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
      ? `It waits for the user in ask_user.\n\n${questionText(questions)}\n\n${questionGuidance(input.name)}`
      : "",
    question
      ? questions.length > 0
        ? ""
        : input.needsInput
          ? `It waits for the user in its ask_user question. You can also answer with agents send (id ${input.name}).`
          : `Answer it with agents send (id ${input.name}). To give it a tool, use agents send with add.`
      : input.archiveHint
        ? `(When its work is merged or you no longer need it, archive it: agents archive ${input.name}.)`
        : "",
  ]
    .filter(Boolean)
    .join("\n")
}

/**
 * The input of a report task. A task input is stored, so its field names are
 * stored names: do not change them (`child` is the subagent, or the agent
 * that got a message).
 */
type ReportInput = {
  /** The agent that gets the report, as a conversation ID. */
  parent: number
  child: string
  childTitle: string
  /**
   * Distinguishes reports of several messages to one agent. Reports of
   * tasks of older versions use it in their request ID.
   */
  key: string
  /**
   * The request ID of the message to the agent. The report gives the answer
   * to this message. Without it (tasks of older versions), the report gives
   * the agent's newest answer.
   */
  request?: string
}

/**
 * The answer of the agent to the message with request ID `request`.
 * Undefined when the message has no answer yet, for example when it was
 * withdrawn from the queue.
 */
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
      /** The `ask_user` questions that were reported; newest last. */
      asked?: string[]
    }
  | {
      phase: "report"
      answer: string
      /** The `answerKey` of the answer; absent in tasks of older versions. */
      answerKey?: string
      /** With a report of an open `ask_user` question: the question. */
      questions?: QuestionView[]
      asked?: string[]
    }

/** How often a report task looks for a new `ask_user` question. */
const QUESTION_POLL_MS = 500

/**
 * Wait until the agent is idle or asks the user a new question in
 * `ask_user` (one that is not in `asked`). An agent that waits in `ask_user`
 * is busy, so the parent would get its question only after the user
 * answered it.
 */
async function idleOrAsking(
  handle: { waitForIdle(context: Context): Promise<unknown> },
  harness: Pick<Harness, "snapshot">,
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
  const asking = (async () => {
    while (!stop.signal.aborted) {
      const open = await openQuestions(harness, target, scoped)
      if (open.some((question) => !asked.includes(question.id ?? ""))) return
      await sleep(QUESTION_POLL_MS, stop.signal).catch(() => undefined)
    }
  })()
  try {
    await Promise.race([idle, asking])
  } finally {
    stop.abort()
  }
}

function createReportTask(host: HostBridge) {
  return defineTask<ReportInput, ReportCheckpoint, null>({
    // Stored name: do not change.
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
        // A turn that ends on a timer, a watch, or a job is `waiting`: wait
        // until the agent works again and ends with a question or done.
        for (;;) {
          if (handle)
            await idleOrAsking(handle, services.harness, target, asked, context)
          // An agent can answer several queued messages before it is idle.
          // Each report gives the answer to its own message. Messages that
          // join one turn share its answer: the answer key lets only one
          // report of it through.
          const own =
            first && task.input.request
              ? await answerTo(
                  services.harness,
                  target,
                  task.input.request,
                  context
                )
              : undefined
          first = false
          const found =
            own ?? (await lastAnswerEntry(services.harness, target, context))
          answer = found?.text ?? "(no answer)"
          key = answerKey(answer, found?.id)
          // A new open question: the report has the question's key, as the
          // text before it can be an answer that the caller saw.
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
          const waiting = () => waitingOn(services.harness, target, context)
          if (
            !handle ||
            questions.length > 0 ||
            subagentMessageKind(answer, needsInput, await waiting()) !==
              "waiting"
          )
            break
          // Sleep at least one time in each pass. If the agent is busy but
          // the harness is idle, waitForIdle resolves at once, and without a
          // sleep this loop never yields to the event loop.
          do await sleep(WAITING_POLL_MS, runtime.signal)
          while (!services.agents.isBusy(task.input.child) && (await waiting()))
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
        // A report of a question: after it, wait for the agent's next answer
        // or question. A question that was answered meanwhile is not sent.
        const reported = questions.flatMap((question) =>
          question.id ? [question.id] : []
        )
        const stillOpen =
          reported.length === 0 ||
          (await openQuestions(services.harness, target, context)).some(
            (question) => reported.includes(question.id ?? "")
          )
        const needsInput =
          questions.length > 0 ||
          Boolean(
            services.agents.list({}).find((agent) => agent.id === input.child)
              ?.needsInput
          )
        // Tree navigation can replace the parent after the spawn.
        const parent = currentAgent(services, input.parent)
        if (stillOpen)
          await sendReport(
            services,
            {
              parent,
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
  /** Its open `ask_user` question, when it waits for the user. */
  question?: OpenQuestion
  /** What the agent waits on: a timer, a watch, or a job. */
  waiting?: string
  worktree?: { path: string; branch: string }
  /** The tool calls that run now (see `runningToolLines`). */
  running?: string[]
}

/**
 * The tool calls that run now in an agent, one per line: the tool, how long
 * it has run, and for bash the command and how long it has had no output.
 */
export function runningToolLines(
  agents: Pick<HostServices["agents"], "runningTools">,
  id: string,
  now = Date.now()
) {
  const bash = bashCalls().filter((call) => call.agentId === id)
  return agents.runningTools(id).map((tool) => {
    // A bash call made through codemode has the ID `<call>/<key>`.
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

/** The send result when the message answered an open question. */
const ANSWERED_NOTE = " Your message answered its open ask_user question."

/** How often a report task checks a waiting agent. */
const WAITING_POLL_MS = 3000

/** The state of an agent for the agents list action. */
function status(item: {
  busy: boolean
  needsInput: boolean
  unread?: boolean
  waiting?: string
}) {
  if (item.needsInput) return "waiting for the user"
  if (item.busy) return "working"
  if (item.waiting) return `waiting on ${item.waiting}`
  return item.unread ? "idle, unread" : "idle"
}

const MACHINE_PARAMETER = Type.Optional(
  Type.String({
    description:
      "Another machine of this Smith hub (label or ID); default: this one",
  })
)

/**
 * The remote machine of a tool call: from `machine`, or from an ID such as
 * `workbox:s12`. Undefined means this machine. Throws for an unknown or
 * offline machine.
 */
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

/** How agents and users write a remote agent: `workbox:s12`. */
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

/**
 * Wait until a remote agent is idle, or waits for the user in an
 * `ask_user` question that is not in `asked`, with long polls. Undefined
 * when the deadline passes first. Network errors end the wait with an error.
 */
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

/** Stored as a task input, like `ReportInput`: do not change the names. */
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
      /** The `ask_user` questions that were reported; newest last. */
      asked?: string[]
    }
  | {
      phase: "report"
      answer: string
      needsInput: boolean
      /** An open question, when the agent waits in `ask_user`. */
      question?: OpenQuestion
      asked?: string[]
      /** The `answerKey` of the answer; absent in tasks of older versions. */
      answerKey?: string
    }

/**
 * Post the answer of a remote agent to the caller when it is idle. It
 * waits through offline periods; the request ID lets only one message through.
 */
function createRemoteReportTask(host: HostBridge) {
  return defineTask<RemoteReportInput, RemoteReportCheckpoint, null>({
    // Stored name: do not change.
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
                archiveHint: input.key.startsWith("spawn"),
              }),
          },
          context
        )
        // After a question, wait for the agent's next answer or question.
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

  /** Like `scheduleReport`, for an agent on another machine. */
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

  /** A request ID that is the same when a tool call runs again. */
  const callRequestId = (api: ToolExecutionApi) =>
    `${String(api.conversationId)}:${api.callId}`

  /** The tool's remote target, or an error result. */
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

  /**
   * Post the answer of `input.child` back to the caller when it is idle. A
   * second report task after a crash is harmless: the message's request ID
   * lets only one message through.
   */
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
      "It works in the background: its messages (done or a question) come in your follow-up queue after your turn, so keep working. Set wait to get its answer as the result. A subagent that waits on a timer, a watch, or a job sends nothing until it is done or asks.",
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
      wait: Type.Optional(Type.Boolean()),
      timeout: Type.Optional(
        Type.Number({
          description: "With wait: give up after this many seconds",
        })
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
        // The sandbox of the other machine is checked there, when bash runs.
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
        const details = {
          agentId: created.agentId,
          machine: connection.profile.id,
          machineLabel: connection.profile.label,
          title,
        }
        if (!args.wait) {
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
            `Started agent ${name} in ${created.cwd} on ${connection.profile.label}. Its answer comes to you as a message when it finishes. Use agents (read, wait, stop, send) with id ${name}.`,
            { details: json({ ...details, status: "running" }) }
          )
        }
        try {
          const done = await remoteWait(
            connection,
            created.agentId,
            args.timeout ? Date.now() + args.timeout * 1000 : undefined,
            context.abortSignal
          )
          if (done)
            await markDelivered(
              services.agents,
              api,
              [
                {
                  agent: `${connection.profile.id}:${created.agentId}`,
                  key: answerKey(done.answer ?? "", done.answerId),
                },
              ],
              context
            )
          return textResult(
            done
              ? `Agent ${name} (in ${created.cwd}) finished.\nIts answer:\n${clip(done.answer ?? "(no answer)", 20_000)}`
              : `Agent ${name} still works after ${args.timeout}s. Check it later with agents read or wait.`,
            {
              details: json({
                ...details,
                status: done ? "done" : "running",
              }),
            }
          )
        } catch (error) {
          return errorResult(
            `Agent ${name} started, but the wait failed: ${error instanceof Error ? error.message : String(error)}`
          )
        }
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
            `This agent already has ${live} running subagents. Wait for one or stop one.`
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
        // A subagent stays in its parent's sidebar project, also with its
        // own cwd, so it shows at once, nested under its parent.
        const group = parentMeta.group ?? parentMeta.cwd
        let worktree:
          | {
              repoRoot: string
              path: string
              branch: string
              createdBranch?: boolean
            }
          | undefined
        if (args.worktree) {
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
      await api.details(
        { agentId: subagent, status: "running", wait: Boolean(args.wait) },
        context
      )
      await services.agents.prompt(subagent, {
        message: args.goal,
        images: [],
        requestId: `spawn:${api.callId}`,
      })
      const meta = services.agents.meta(subagent)
      const title = args.name ?? meta.name ?? args.goal.slice(0, 60)
      const where = meta.worktree
        ? `in worktree ${meta.worktree.path} (branch ${meta.worktree.branch})`
        : `in ${meta.cwd}`
      const missing = missingToolsText(
        toolAccess(findProfile(meta.profile, settings.profiles), meta.limits)
      )
      const cannot = missing ? ` ${missing}.` : ""
      if (!args.wait) {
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
          `Started subagent ${subagent} ${where}.${cannot} Its answer comes to you as a message when it finishes. Use agents (read, wait, stop, send) with id ${subagent}.`,
          {
            details: json({
              agentId: subagent,
              title,
              status: "running",
              ...(meta.worktree ? { worktree: meta.worktree } : {}),
            }),
          }
        )
      }
      const finished = await within(
        waitIdle(services, conversationOf(subagent), context),
        args.timeout ? args.timeout * 1000 : undefined
      )
      const found = await lastAnswerEntry(
        services.harness,
        conversationOf(subagent),
        context
      )
      if (finished && found)
        await markDelivered(
          services.agents,
          api,
          [{ agent: subagent, key: answerKey(found.text, found.id) }],
          context
        )
      const answer = found?.text
      return textResult(
        finished
          ? `Subagent ${subagent} (${where}) finished.${cannot}\nIts answer:\n${clip(answer ?? "(no answer)", 20_000)}`
          : `Subagent ${subagent} still works after ${args.timeout}s. Check it later with agents read or wait.`,
        {
          details: json({
            agentId: subagent,
            title,
            status: finished ? "done" : "running",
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
    timeout?: number | undefined
    any?: boolean | undefined
    message?: string | undefined
    mode?: "followUp" | "steer" | undefined
    wait?: boolean | undefined
    noReply?: boolean | undefined
    add?: string[] | undefined
    remove?: string[] | undefined
    machine?: string | undefined
    query?: string | undefined
    entry?: number | undefined
    item?: string | undefined
    position?: number | undefined
  }

  /** The send action: a message to another agent. */
  const sendMessage = async (
    args: AgentsArgs,
    api: ToolExecutionApi,
    context: Context
  ) => {
    const services = await host.ready(context.abortSignal)
    if (!args.id || args.message === undefined)
      return errorResult("send needs id and message.")
    const message = args.message
    if (args.noReply && args.wait)
      return errorResult("noReply and wait do not go together.")
    // A notice: the other agent's answer stays in its own conversation.
    const noticeNote = args.noReply ? ", a notice: no reply expected" : ""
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
          },
        })) as RemoteAgent & { answered?: boolean }
      } catch (error) {
        return errorResult(
          error instanceof Error ? error.message : String(error)
        )
      }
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
      if (!args.wait) {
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
          `Sent to agent ${name}.${sent.answered ? ANSWERED_NOTE : ""} Its answer comes to you as a message.`,
          {
            details: {
              agentId: id,
              machine: connection.profile.id,
              title: sent.title,
            },
          }
        )
      }
      try {
        const done = await remoteWait(
          connection,
          id,
          args.timeout ? Date.now() + args.timeout * 1000 : undefined,
          context.abortSignal
        )
        if (done)
          await markDelivered(
            services.agents,
            api,
            [
              {
                agent: `${connection.profile.id}:${id}`,
                key: answerKey(done.answer ?? "", done.answerId),
              },
            ],
            context
          )
        return textResult(
          done
            ? `Agent ${name} answered:\n${clip(done.answer ?? "(no answer)", 20_000)}`
            : `Agent ${name} still works after ${args.timeout}s.`,
          {
            details: {
              agentId: id,
              machine: connection.profile.id,
              title: sent.title,
            },
          }
        )
      } catch (error) {
        return errorResult(
          error instanceof Error ? error.message : String(error)
        )
      }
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
      // A message to the parent is a note: the parent answers with
      // agents send when it wants to, so no report comes back.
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
    })
    const answered = sent.answered ? ANSWERED_NOTE : ""
    const title =
      services.agents.list({}).find((item) => item.id === target)?.title ??
      target
    if (args.noReply)
      return textResult(
        `Delivered to agent ${target}.${answered} Its answer stays in its own conversation.`,
        { details: { agentId: target, title } }
      )
    if (!args.wait) {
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
    const finished = await within(
      waitIdle(services, conversationOf(target), context),
      args.timeout ? args.timeout * 1000 : undefined
    )
    const found = await lastAnswerEntry(
      services.harness,
      conversationOf(target),
      context
    )
    if (finished && found)
      await markDelivered(
        services.agents,
        api,
        [{ agent: target, key: answerKey(found.text, found.id) }],
        context
      )
    const answer = found?.text
    return textResult(
      finished
        ? `Agent ${target} answered:\n${clip(answer ?? "(no answer)", 20_000)}`
        : `Agent ${target} still works after ${args.timeout}s.`,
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
          `/api/machine/agent/read?id=${encodeURIComponent(id)}&last=${last}${args.include_tools ? "&includeTools=1" : ""}`
        )) as RemoteAgent & { text: string }
        return textResult(
          [
            `Agent ${remoteName(connection, id)}: ${result.title} (${result.busy ? "working" : "idle"}${result.needsInput ? ", waiting for the user" : ""})`,
            `Machine: ${connection.profile.label}. Directory: ${result.cwd}${result.worktree ? ` (worktree, branch ${result.worktree.branch})` : ""}`,
            ...(result.running ?? []).map((line) => `Now: ${line}`),
            "",
            clip(result.text || "(no messages)", 40_000),
            ...(result.needsInput && result.question
              ? [
                  "",
                  openQuestionBlock(
                    remoteName(connection, id),
                    remoteQuestion(result.question)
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
    const text = await transcriptText(
      services.harness,
      conversationOf(target),
      { last, includeTools: Boolean(args.include_tools) },
      context
    )
    // An idle agent's transcript ends with its answer: the caller has
    // seen it, so no report sends it again.
    if (summary && !summary.busy) {
      const found = await lastAnswerEntry(
        services.harness,
        conversationOf(target),
        context
      )
      if (found)
        await markDelivered(
          services.agents,
          api,
          [{ agent: target, key: answerKey(found.text, found.id) }],
          context
        )
    }
    const meta = services.agents.meta(target)
    const running = runningToolLines(services.agents, target)
    const questions = await openQuestions(
      services.harness,
      conversationOf(target),
      context
    )
    const asks =
      services.agents.isBusy(target) || summary?.needsInput ? questions : []
    return textResult(
      [
        `Agent ${target}: ${summary?.title ?? ""} (${summary?.busy ? "working" : "idle"}${summary?.needsInput || asks.length > 0 ? ", waiting for the user" : ""})`,
        `Directory: ${meta.cwd}${meta.worktree ? ` (worktree, branch ${meta.worktree.branch})` : ""}`,
        ...running.map((line) => `Now: ${line}`),
        "",
        clip(text || "(no messages)", 40_000),
        ...(asks.length > 0 ? ["", openQuestionBlock(target, asks)] : []),
      ].join("\n")
    )
  }

  /** The read action with entry: the messages around a search hit. */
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

  /** The search action: messages of all agents that match a query. */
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
          ? { project: meta.group ?? meta.cwd }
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
            ? { project: meta.group ?? meta.cwd }
            : {}
      )
      .slice(0, 50)
    if (items.length === 0) return textResult(`No agents (${scope}).`)
    const withWaiting = await Promise.all(
      items.map(async (item) => {
        if (item.busy || item.needsInput) return item
        const waiting = await waitingOn(
          services.harness,
          conversationOf(item.id),
          context
        )
        return waiting ? { ...item, waiting } : item
      })
    )
    return textResult(
      withWaiting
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

  /** One agent that `wait` looks at, on this machine or a remote one. */
  type WaitTarget =
    | { kind: "local"; id: string }
    | { kind: "remote"; connection: RemoteConnection; id: string }

  type WaitState = {
    name: string
    /** The delivered-list name of the agent. */
    agent: string
    /** `question`: it waits for the user in `ask_user`. */
    state: "working" | "idle" | "waiting" | "question" | "unknown"
    waiting?: string
    /** With state `question`: its open questions. */
    questions?: QuestionView[]
    answer?: string
    key?: string
    error?: string
  }

  /** The state of an agent now, without waiting. */
  const waitState = async (
    services: HostServices,
    target: WaitTarget,
    context: Context
  ): Promise<WaitState> => {
    if (target.kind === "remote") {
      const name = remoteName(target.connection, target.id)
      const agent = `${target.connection.profile.id}:${target.id}`
      try {
        const result = await remoteWait(
          target.connection,
          target.id,
          Date.now() + 1,
          context.abortSignal
        )
        if (!result) return { name, agent, state: "working" }
        if (!result.idle)
          return {
            name,
            agent,
            state: "question",
            questions: remoteQuestion(result.question),
            ...(result.question ? { key: `q${result.question.id}` } : {}),
          }
        const answer = result.answer ?? "(no answer)"
        return {
          name,
          agent,
          state: result.waiting ? "waiting" : "idle",
          ...(result.waiting ? { waiting: result.waiting } : {}),
          answer,
          key: answerKey(answer, result.answerId),
        }
      } catch (error) {
        return {
          name,
          agent,
          state: "unknown",
          error: error instanceof Error ? error.message : String(error),
        }
      }
    }
    const { id } = target
    if (services.agents.isBusy(id)) {
      const questions = await openQuestions(
        services.harness,
        conversationOf(id),
        context
      )
      return questions.length > 0
        ? {
            name: id,
            agent: id,
            state: "question",
            questions,
            key: `q${questions[0]!.id}`,
          }
        : { name: id, agent: id, state: "working" }
    }
    const waiting = await waitingOn(
      services.harness,
      conversationOf(id),
      context
    )
    const found = await lastAnswerEntry(
      services.harness,
      conversationOf(id),
      context
    )
    const answer = found?.text ?? "(no answer)"
    return {
      name: id,
      agent: id,
      state: waiting ? "waiting" : "idle",
      ...(waiting ? { waiting } : {}),
      answer,
      key: answerKey(answer, found?.id),
    }
  }

  const waitAgents = async (
    args: AgentsArgs,
    api: ToolExecutionApi,
    context: Context
  ) => {
    const services = await host.ready(context.abortSignal)
    const values = args.ids ?? (args.id ? [args.id] : [])
    if (values.length === 0) return errorResult("wait needs ids.")
    const targets: WaitTarget[] = []
    try {
      for (const value of values) {
        const remote = remoteTarget(services, args.machine, value)
        if (remote?.id)
          targets.push({
            kind: "remote",
            connection: remote.connection,
            id: remote.id,
          })
        else targets.push({ kind: "local", id: requireAgent(services, value) })
      }
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : String(error))
    }
    const deadline = args.timeout ? Date.now() + args.timeout * 1000 : undefined
    const delivered =
      (await api.snapshot(DeliveredDoc, api.conversationId, context))?.items ??
      {}
    // How the caller knows each answer: shown by a tool before, sent as a
    // report (still in its queue, or read), or not at all.
    const seen = new Map<string, "shown" | "queued" | "read" | "new">()
    const known = async (state: WaitState) => {
      if (state.state !== "idle" || state.key === undefined) return "none"
      const id = `${state.agent}:${state.key}`
      const cached = seen.get(id)
      if (cached && cached !== "new") return cached
      let result: "shown" | "queued" | "read" | "new"
      if (delivered[state.agent]?.includes(state.key)) result = "shown"
      else {
        const report = await services.harness.commit(
          (tx) =>
            tx.submissionByRequest(
              api.conversationId,
              `report:${state.agent}:${state.key}`
            ),
          context
        )
        result = !report
          ? "new"
          : report.status === "queued"
            ? "queued"
            : "read"
      }
      seen.set(id, result)
      return result
    }
    // `any` waits for an answer that the caller has not seen yet; `all`
    // waits until no agent works.
    const arrived = async (state: WaitState) => {
      if (state.state === "question") return true
      const how = await known(state)
      return how === "new" || how === "queued"
    }
    let states: WaitState[]
    for (;;) {
      states = await Promise.all(
        targets.map((target) => waitState(services, target, context))
      )
      const done = args.any
        ? (await Promise.all(states.map(arrived))).some(Boolean)
        : states.every((state) => state.state !== "working")
      if (done || (deadline !== undefined && Date.now() >= deadline)) break
      // Local agents end their turns in the harness; a short poll keeps
      // this simple for a mix of local and remote agents.
      await sleep(
        Math.min(
          targets.some((target) => target.kind === "remote") ? 3000 : 500,
          deadline === undefined ? 3000 : Math.max(0, deadline - Date.now())
        ),
        context.abortSignal
      )
    }
    const hows = await Promise.all(states.map(known))
    const asking = states.some((state) => state.state === "question")
    const finished = args.any
      ? asking || hows.some((how) => how === "new" || how === "queued")
      : states.every((state) => state.state !== "working")
    // The caller sees the new answers now: no report sends them again, and
    // the reports that are still queued are taken back.
    const withdrawn = await markDelivered(
      services.agents,
      api,
      states.flatMap((state, index) =>
        (hows[index] === "new" ||
          hows[index] === "queued" ||
          state.state === "question") &&
        state.key
          ? [{ agent: state.agent, key: state.key }]
          : []
      ),
      context
    )
    // A queued report that is not there now already came to the caller.
    const shown = states.map((state, index) => {
      const how = hows[index]!
      if (how !== "queued") return how
      return withdrawn.has(`${state.agent}:${state.key}`) ? "new" : "read"
    })
    const rank = { new: 0, read: 1, shown: 1, none: 2 } as const
    const order = (item: { state: WaitState; how: keyof typeof rank }) =>
      item.state.state === "question" ? -1 : rank[item.how]
    const parts = states
      .map((state, index) => ({ state, how: shown[index]! }))
      .toSorted((a, b) => order(a) - order(b))
      .map(({ state, how }) => {
        if (state.state === "question")
          return `## ${state.name} (waits for the user in ask_user)\n${openQuestionBlock(state.name, state.questions ?? []) || "(its question did not come)"}`
        if (state.state === "unknown")
          return `## ${state.name} (unknown: ${state.error})`
        if (state.state === "working") return `## ${state.name} (still working)`
        if (state.state === "waiting")
          return `## ${state.name} (idle, waiting on ${state.waiting})\n${clip(state.answer ?? "(no answer)", 8000)}`
        if (how === "new")
          return `## ${state.name} (idle, new answer)\n${clip(state.answer ?? "(no answer)", 8000)}`
        return `## ${state.name} (idle, you saw this answer before)\n${clip(state.answer ?? "(no answer)", 2000)}`
      })
    const head = finished
      ? args.any
        ? asking
          ? "An agent waits for the user."
          : "An agent has a new answer."
        : "No agent works now."
      : `Timed out after ${args.timeout}s.`
    return textResult(`${head}\n\n${parts.join("\n\n")}`)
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

  /**
   * Run `action` for each ID, on this machine or a remote one. Returns one
   * line for each agent, so a bad ID does not stop the others.
   */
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
      (id) => {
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
        return `Archived ${id}.`
      },
      async (connection, id) => {
        await connection.request("POST", "/api/machine/agent/archive", {
          body: { id, restore },
        })
        return `${restore ? "Restored" : "Archived"} ${remoteName(connection, id)}.`
      }
    )
  }

  /** True when `id` is a subagent of `ancestor`, or a subagent of one of them. */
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

  /** Who queued an item, for the queue and unsend actions. */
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

  /** The text of a queued item on one line, cut to `limit` characters. */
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

  /**
   * The target of the queue and unsend actions, and whether the caller may
   * see and remove all of its items: only for its own subagents.
   */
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

  /** The queue action: the items that wait in an agent's follow-up queue. */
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

  /** The unsend action: take one item out of an agent's follow-up queue. */
  const unsendItem = async (
    args: AgentsArgs,
    api: ToolExecutionApi,
    context: Context
  ) => {
    // A rerun after a restart gives the result of the first run.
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
    // The user did not remove their own prompt: tell them in that agent.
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

  /**
   * The edit and move actions: change the text (or lane) of one queued item,
   * or move it to another place. Both requeue the whole queue in its new
   * order (`agents.requeue`), so the items get new IDs; senders and times
   * stay.
   */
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
    "wait",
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
      "wait (until no agent of ids works, or with any: until one has an answer you have not seen; returns their answers; an agent that waits for the user in ask_user ends the wait, with its question);",
      "send (message to id: your subagent, your parent, or another agent. mode followUp (default): after its current work; steer: into its current work at its next tool call, and you cannot take it back. With wait, the result is its answer; else its answer comes to you as a message. noReply: a notice: its answer stays in its own conversation and does not come to you (for agents that are not yours, when you only tell them something; not with wait). add and remove change your subagent's tools, e.g. add ['ask_user'] answers a request for a tool. A message to an agent that waits in ask_user answers its question, in both modes. A message to your parent always goes into its follow-up queue);",
      "queue (the messages that wait in the follow-up queue of id, with item IDs: all for your subagents, else only yours);",
      "unsend (take item out of the queue of id before the agent gets it: any item of your subagents, else only yours);",
      "edit (change the message or mode of item in the queue of id; same rule as unsend); move (put item at position in the queue of your subagent id). Edit and move give the items new IDs;",
      "stop (stop the current work of ids, like Esc); archive, restore (hide or show ids in the sidebar; not a busy agent); mark_read, mark_unread.",
      "An answer that wait or read gave you does not come again as a message.",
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
      timeout: Type.Optional(
        Type.Number({ description: "wait, and send with wait: seconds" })
      ),
      any: Type.Optional(Type.Boolean()),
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
      wait: Type.Optional(
        Type.Boolean({ description: "send: wait for the answer" })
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
      if (action === "wait") return waitAgents(args, api, context)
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
