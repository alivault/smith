import type { Context } from "@earendil-works/chord/context"
import type { JsonValue } from "@earendil-works/chord/json"
import type {
  ConversationDocToken,
  ConversationId,
  EntryRecord,
  Extension,
  JsonObject,
  SessionDocToken,
  ToolExecutionResult,
} from "@earendil-works/pi-durable"

import type { AgentFeature } from "../core/agent-features.ts"
import type {
  HostAgentMeta,
  HostAgentSummary,
  HostAgents,
  HostServices,
  HostTerminals,
} from "../extensions/host.ts"
import type { PreviewSource } from "../services/dev-server-url.ts"
import type { StateProvider } from "./toolkit.ts"

export type SmithAgentFeature = AgentFeature

export type SmithPluginConfigField = {
  key: string
  title: string
  description?: string
  type: "boolean" | "number" | "string" | "text"
  default: JsonValue
  minimum?: number
  maximum?: number
  pattern?: string
  patternMessage?: string
}

export type SmithPluginManifest = {
  id: string
  title: string
  version: string
  configuration?: readonly SmithPluginConfigField[]
  features?: readonly string[]
}

export type SmithPluginDocs = {
  doc<T extends JsonObject>(token: SessionDocToken<T>): Promise<T>
  doc<T extends JsonObject>(
    token: ConversationDocToken<T>,
    conversationId: ConversationId
  ): Promise<T>
}

export type SmithPluginServices = {
  readonly dataDir: string
  readonly database: string
  readonly agentDir: string
  settings: {
    get(key: string): unknown
  }
  config: {
    get(): Readonly<Record<string, JsonValue>>
  }
  conversations: {
    ids(): Promise<ReadonlySet<string>>
    onEntry(listener: (entry: EntryRecord) => void): SmithPluginDisposer
  }
  ready(context?: Context): Promise<SmithPluginServices>
  readonly stopping: boolean
  readonly retiring: boolean
  onReady(listener: () => void | Promise<void>): void
  agents: {
    current(id: string | undefined): string | undefined
    has(id: string | undefined): id is string
    meta(id: string): HostAgentMeta
    isBusy(id: string): boolean
    list(filter: { parent?: string; project?: string }): HostAgentSummary[]
    subagents(id: string): string[]
    descendants(id: string): Array<{ id: string; title: string }>
    stateChanged(id: string): void
    archivedAgents(): ReturnType<HostAgents["archivedAgents"]>
    notify(
      conversationId: ConversationId,
      text: string,
      requestId: string,
      context: Context
    ): Promise<void>
    actionDenied(
      conversationId: ConversationId,
      action: string
    ): Promise<ToolExecutionResult | undefined>
    commandRefusal(
      conversationId: ConversationId,
      command: string,
      cwd: string
    ): Promise<string | undefined>
  }
  terminals: HostTerminals
  readonly browser: HostServices["browser"]
  readonly userTabs: HostServices["userTabs"]
  readonly originals: HostServices["originals"]
  preview: {
    announce(
      conversationId: ConversationId,
      cwd: string,
      url: { port: number; path: string },
      source: PreviewSource | undefined,
      context?: Context
    ): Promise<boolean>
  }
  tasks: {
    cancel(taskId: string, context: Context): Promise<void>
  }
  documents: {
    read<T extends JsonObject>(
      token: ConversationDocToken<T>,
      conversationId: ConversationId,
      context: Context
    ): Promise<T | undefined>
    readSession<T extends JsonObject>(
      token: SessionDocToken<T>,
      context: Context
    ): Promise<T | undefined>
    update<T extends JsonObject, R>(
      token: ConversationDocToken<T>,
      conversationId: ConversationId,
      update: (draft: T) => R,
      context: Context
    ): Promise<R>
    updateSession<T extends JsonObject, R>(
      token: SessionDocToken<T>,
      update: (draft: T) => R,
      context: Context
    ): Promise<R>
    transaction<R>(
      run: (docs: SmithPluginDocs) => Promise<R>,
      context: Context
    ): Promise<R>
  }
}

export type SmithPluginCommandInput = {
  agentId: string
  conversationId: ConversationId
  body: Record<string, unknown>
}

export type SmithPluginCommand = {
  readonly readOnly?: boolean
  run(
    input: SmithPluginCommandInput,
    services: SmithPluginServices,
    context: Context
  ): Promise<unknown>
}

export class PluginCommandError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "PluginCommandError"
  }
}

export type SmithPluginDisposer = () => void

export type SmithPluginStart = (
  services: SmithPluginServices,
  context: Context
) => void | SmithPluginDisposer | Promise<void | SmithPluginDisposer>

export type SmithPluginContributions = {
  readonly services: SmithPluginServices
  extension(extension: Extension): void
  state(provider: Omit<StateProvider, "key">): void
  agentFeature(feature: SmithAgentFeature): void
  command(name: string, command: SmithPluginCommand): void
  service(name: string, value: unknown): void
  replaceExtension(extension: Extension): void
  disableRefusal(check: () => string | undefined): void
  start(run: SmithPluginStart): void
  dispose(dispose: SmithPluginDisposer): void
}

export type SmithPluginRouteRequest = {
  readonly query: URLSearchParams
  body<T = Record<string, unknown>>(): Promise<T>
  folder(path: unknown): Promise<string>
  repositoryChanged(folder: string): void
  complete(prompt: string): Promise<string>
}

export type SmithPluginRoute = {
  readonly method: "GET" | "POST"
  readonly path: `/api/${string}`
  run(request: SmithPluginRouteRequest): Promise<unknown>
}

export type SmithPlugin = {
  manifest: SmithPluginManifest
  routes?: readonly SmithPluginRoute[]
  contribute(contributions: SmithPluginContributions): void | Promise<void>
}
