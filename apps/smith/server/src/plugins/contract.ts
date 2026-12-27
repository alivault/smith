/**
 * The internal contract for Smith's built-in plugins.
 *
 * This is the first step toward a public plugin API. Plugins contribute
 * through this context instead of importing Smith's services or the Durable
 * harness. The host owns the registries and gives each plugin only the
 * capabilities it needs.
 */
import type { Context } from "@earendil-works/chord/context"
import type { JsonValue } from "@earendil-works/chord/json"
import type {
  ConversationDocToken,
  ConversationId,
  Extension,
  JsonObject,
  ToolExecutionResult,
} from "@earendil-works/pi-durable"

import type { AgentFeature } from "../core/agent-features.ts"
import type { StateProvider } from "./toolkit.ts"

export type SmithAgentFeature = AgentFeature

/** One host-rendered configuration value of a plugin. */
export type SmithPluginConfigField = {
  key: string
  title: string
  description?: string
  type: "boolean" | "number" | "string" | "text"
  default: JsonValue
  /** Bounds for a number. */
  minimum?: number
  maximum?: number
}

export type SmithPluginManifest = {
  id: string
  title: string
  version: string
  /** Configuration fields that the host stores and validates. */
  configuration?: readonly SmithPluginConfigField[]
}

/** Host services a plugin command may use. */
export type SmithPluginServices = {
  /** Smith's data directory. Built-in plugins are trusted with it. */
  readonly dataDir: string
  /** Read one of Smith's live settings. */
  settings: {
    get(key: string): unknown
  }
  /** This plugin's own configuration, as stored by the host. */
  config: {
    get(): Readonly<Record<string, JsonValue>>
  }
  /** The conversations that exist now, for cleanup and discovery. */
  conversations: {
    ids(): Promise<ReadonlySet<string>>
  }
  /** Agent capabilities: background messages and what an agent may use. */
  agents: {
    /**
     * Send a background message to the agent that owns a conversation, or to
     * the one that replaced it through tree navigation. `requestId` makes a
     * retry find the same submission.
     */
    notify(
      conversationId: ConversationId,
      text: string,
      requestId: string,
      context: Context
    ): Promise<void>
    /** A refusal when the agent may not use `action`, else undefined. */
    actionDenied(
      conversationId: ConversationId,
      action: string
    ): Promise<ToolExecutionResult | undefined>
    /** Why the agent may not run `command` in `cwd`, else undefined. */
    commandRefusal(
      conversationId: ConversationId,
      command: string,
      cwd: string
    ): Promise<string | undefined>
  }
  /** The background tasks that the host runs for conversations. */
  tasks: {
    /** Abort a task; its abort handler updates its documents. */
    cancel(taskId: string, context: Context): Promise<void>
  }
  documents: {
    /** Read one of a plugin's documents. */
    read<T extends JsonObject>(
      token: ConversationDocToken<T>,
      conversationId: ConversationId,
      context: Context
    ): Promise<T | undefined>
    /**
     * Change one of the plugin's conversation documents in its own durable
     * transaction. `update` may return a plain result for the caller.
     */
    update<T extends JsonObject, R>(
      token: ConversationDocToken<T>,
      conversationId: ConversationId,
      update: (draft: T) => R,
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
  /** A read-only command may be called with GET and its query as the body. */
  readonly readOnly?: boolean
  run(
    input: SmithPluginCommandInput,
    services: SmithPluginServices,
    context: Context
  ): Promise<unknown>
}

/** A plugin refused the caller's input. The HTTP API reports it as a 400. */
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

/** What a plugin may add while it is loaded. The host owns the namespaces. */
export type SmithPluginContributions = {
  /** The host services for this plugin, available while it declares hooks. */
  readonly services: SmithPluginServices
  extension(extension: Extension): void
  /** The host registers this under the plugin's id. */
  state(provider: Omit<StateProvider, "key">): void
  /**
   * Take part in an agent's lifecycle: waiting and needs-input state, the
   * jobs on the sidebar, and cleanup on tool results, idle, interrupt, and
   * archive. The host namespaces the feature's id with the plugin id.
   */
  agentFeature(feature: SmithAgentFeature): void
  /** Commands are addressed as /api/plugins/<plugin id>/<name>. */
  command(name: string, command: SmithPluginCommand): void
  /** Start background work once the host is ready. Return a disposer to stop it. */
  start(run: SmithPluginStart): void
  /** Cleanup for work started while the plugin declares its contributions. */
  dispose(dispose: SmithPluginDisposer): void
}

export type SmithPlugin = {
  manifest: SmithPluginManifest
  contribute(contributions: SmithPluginContributions): void | Promise<void>
}
