/**
 * The generic hooks by which a feature takes part in an agent's lifecycle.
 *
 * The agent core does not know about questions, jobs, or timers. Each
 * feature registers how to read its state, what that state means for the
 * sidebar (waiting, needs input, job dots), and what to do when a tool call
 * ends, the agent becomes idle, is interrupted, is archived, or receives a
 * message that may answer it.
 */
import type { Context } from "@earendil-works/chord/context"
import type {
  ConversationId,
  DocumentReader,
  Harness,
} from "@earendil-works/pi-durable"

import { activeReports } from "./reports.ts"

export type AgentJob = {
  id: string
  name: string
  state: "running" | "input" | "failed"
  /** When a failed job ended. Clients use it to remember that they saw it. */
  endedAt?: number
}

/** A job that the sidebar shows as needing the user's attention. */
export type AgentJobWait = { jobId: string; name: string; prompt: string }

export type AgentFeatureImage = {
  type: "image"
  mimeType: string
  data: string
}

export type AgentFeatureAnswer = {
  questionId?: string
  /** The feature validates its own value; most features ignore this. */
  value: unknown
  via: "chat" | "agent" | "ui"
  images: readonly AgentFeatureImage[]
}

type FeatureCall = {
  conversationId: ConversationId
  state: unknown
  context: Context
}

export type AgentFeature = {
  /** Unique across Smith, stable while the feature is loaded. */
  id: string
  /** Registration order for combined waiting labels; smaller comes first. */
  order?: number
  /** Document kinds that change this feature's state. */
  kinds: readonly string[]
  /** Read the feature's state. It must have no side effects; `waitingOn` uses it too. */
  read(
    reader: DocumentReader,
    conversationId: ConversationId,
    context: Context
  ): Promise<unknown>
  /**
   * Adjust the state when an agent loads, for example close waits that no
   * run owns. Return the state that the core should keep.
   */
  onLoad?(input: {
    conversationId: ConversationId
    state: unknown
    live: boolean
    context: Context
  }): Promise<unknown>
  /** The new state after one of the `kinds` changed. */
  observe?(input: {
    kind: string
    value: unknown
    previous: unknown
    conversationId: ConversationId
  }): unknown
  /** What the agent waits on because of this feature. */
  waiting?(state: unknown): string | undefined
  /** Whether the feature's state needs the user. */
  needsInput?(state: unknown): boolean
  /** What the feature asks the user, in words, for the lists of agents. */
  needsInputText?(state: unknown): string | undefined
  /** Details when the feature makes the agent wait for the user. */
  needsInputJob?(state: unknown): AgentJobWait | undefined
  /** Jobs that the sidebar shows as dots on the agent's row. */
  jobs?(state: unknown, turnStartedAt?: number): AgentJob[] | undefined
  /** A tool call ended; close the wait of that call, if the feature has one. */
  toolResult?(input: FeatureCall & { callId: string }): Promise<void>
  /** The agent's turn ended or a new prompt starts with no run. */
  idle?(input: FeatureCall): Promise<void>
  /** The agent is interrupted (a stop or abort). */
  interrupt?(input: FeatureCall): Promise<void>
  /** The agent is archived. */
  archive?(input: FeatureCall): Promise<void>
  /** A chat message or the web UI sent an answer. True when the feature took it. */
  answer?(input: FeatureCall & AgentFeatureAnswer): Promise<boolean>
}

const features = new Map<string, AgentFeature>()

/** Register a feature for the agent core. Returns a disposer. */
export function registerAgentFeature(feature: AgentFeature) {
  features.set(feature.id, feature)
  return () => {
    if (features.get(feature.id) === feature) features.delete(feature.id)
  }
}

/** The features, in the order that waiting labels combine them. */
export function agentFeatures(): readonly AgentFeature[] {
  return [...features.values()].sort(
    (left, right) => (left.order ?? 100) - (right.order ?? 100)
  )
}

export function agentFeatureKinds() {
  return new Set(agentFeatures().flatMap((feature) => feature.kinds))
}

/** Join waiting labels in feature order. */
export function joinWaiting(parts: readonly (string | undefined)[]) {
  const list = parts.filter((part): part is string => Boolean(part))
  return list.length > 0 ? list.join(" and ") : undefined
}

/** A short text that changes when the dots of an agent change. */
export function agentJobsSignature(jobs: AgentJob[] | undefined) {
  return (jobs ?? []).map((job) => `${job.id}:${job.state}`).join(",")
}

/**
 * What an agent waits on now, read from every feature and the outstanding
 * report tasks. This has no side effects, for a caller that only asks.
 */
export async function waitingFor(
  reader: DocumentReader & Pick<Harness, "commit">,
  conversationId: ConversationId,
  context: Context
) {
  const [states, reports] = await Promise.all([
    Promise.all(
      agentFeatures().map(async (feature) => {
        const state = await feature.read(reader, conversationId, context)
        return [feature.id, feature.waiting?.(state)] as const
      })
    ),
    activeReports(reader, context, conversationId),
  ])
  const parts = states.map(([, part]) => part)
  if (reports.get(conversationId)?.size) parts.push("subagents")
  return joinWaiting(parts)
}
