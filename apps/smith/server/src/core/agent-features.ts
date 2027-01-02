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
  endedAt?: number
}

export type AgentJobWait = { jobId: string; name: string; prompt: string }

export type AgentFeatureImage = {
  type: "image"
  mimeType: string
  data: string
}

export type AgentFeatureAnswer = {
  questionId?: string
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
  id: string
  order?: number
  kinds: readonly string[]
  read(
    reader: DocumentReader,
    conversationId: ConversationId,
    context: Context
  ): Promise<unknown>
  onLoad?(input: {
    conversationId: ConversationId
    state: unknown
    live: boolean
    context: Context
  }): Promise<unknown>
  observe?(input: {
    kind: string
    value: unknown
    previous: unknown
    conversationId: ConversationId
  }): unknown
  waiting?(state: unknown): string | undefined
  needsInput?(state: unknown): boolean
  needsInputText?(state: unknown): string | undefined
  needsInputJob?(state: unknown): AgentJobWait | undefined
  jobs?(state: unknown, turnStartedAt?: number): AgentJob[] | undefined
  toolResult?(input: FeatureCall & { callId: string }): Promise<void>
  idle?(input: FeatureCall): Promise<void>
  interrupt?(input: FeatureCall): Promise<void>
  archive?(input: FeatureCall): Promise<void>
  answer?(input: FeatureCall & AgentFeatureAnswer): Promise<boolean>
}

const features = new Map<string, AgentFeature>()

export function registerAgentFeature(feature: AgentFeature) {
  features.set(feature.id, feature)
  return () => {
    if (features.get(feature.id) === feature) features.delete(feature.id)
  }
}

export function agentFeatures(): readonly AgentFeature[] {
  return [...features.values()].sort(
    (left, right) => (left.order ?? 100) - (right.order ?? 100)
  )
}

export function agentFeatureKinds() {
  return new Set(agentFeatures().flatMap((feature) => feature.kinds))
}

export function joinWaiting(parts: readonly (string | undefined)[]) {
  const list = parts.filter((part): part is string => Boolean(part))
  return list.length > 0 ? list.join(" and ") : undefined
}

export function agentJobsSignature(jobs: AgentJob[] | undefined) {
  return (jobs ?? []).map((job) => `${job.id}:${job.state}`).join(",")
}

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
