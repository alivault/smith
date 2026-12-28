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
  /** For text: a regular expression that the whole value must match. */
  pattern?: string
  /** The error shown when the value does not match the pattern. */
  patternMessage?: string
}

export type SmithPluginManifest = {
  id: string
  title: string
  version: string
  /** Configuration fields that the host stores and validates. */
  configuration?: readonly SmithPluginConfigField[]
  /** Extra client features that the plugin makes available while loaded. */
  features?: readonly string[]
}

/** The documents of a plugin, inside one host transaction. */
export type SmithPluginDocs = {
  doc<T extends JsonObject>(token: SessionDocToken<T>): Promise<T>
  doc<T extends JsonObject>(
    token: ConversationDocToken<T>,
    conversationId: ConversationId
  ): Promise<T>
}

/** Host services a plugin command may use. */
export type SmithPluginServices = {
  /** Smith's data directory. Built-in plugins are trusted with it. */
  readonly dataDir: string
  /** The durable database, for an index that a plugin builds from it. Only read it. */
  readonly database: string
  /** Pi's agent directory, for plugins that read Pi's configuration. */
  readonly agentDir: string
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
    /**
     * Hear of each entry after it is stored. The listener runs for every
     * entry of every agent, so it must be cheap. Returns how to stop.
     */
    onEntry(listener: (entry: EntryRecord) => void): SmithPluginDisposer
  }
  /** Wait until Smith's host services are bound, then return these services. */
  ready(context?: Context): Promise<SmithPluginServices>
  /** Whether the server is shutting down. */
  readonly stopping: boolean
  /** Whether Smith will leave this plugin disabled after the next start. */
  readonly retiring: boolean
  /** Run once Smith's host services are bound. */
  onReady(listener: () => void | Promise<void>): void
  /** Agent capabilities: background messages and what an agent may use. */
  agents: {
    /** The visible agent for an ID, after tree navigation replacements. */
    current(id: string | undefined): string | undefined
    has(id: string | undefined): id is string
    meta(id: string): HostAgentMeta
    isBusy(id: string): boolean
    list(filter: { parent?: string; project?: string }): HostAgentSummary[]
    /** Direct subagents of an agent. */
    subagents(id: string): string[]
    /** The agents below an agent at any depth, also archived ones. */
    descendants(id: string): Array<{ id: string; title: string }>
    /** Tell the clients that this plugin has new state for an agent. */
    stateChanged(id: string): void
    archivedAgents(): ReturnType<HostAgents["archivedAgents"]>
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
  /** The terminals and pseudo-terminals of Smith. */
  terminals: HostTerminals
  /** Smith's browser manager and the user's shared tabs. */
  readonly browser: HostServices["browser"]
  readonly userTabs: HostServices["userTabs"]
  /** Full-size images the model gets smaller, for the user's image viewer. */
  readonly originals: HostServices["originals"]
  preview: {
    /** Tell clients that an agent started a local dev server. */
    announce(
      conversationId: ConversationId,
      cwd: string,
      url: { port: number; path: string },
      source: PreviewSource | undefined,
      context?: Context
    ): Promise<boolean>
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
    readSession<T extends JsonObject>(
      token: SessionDocToken<T>,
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
    updateSession<T extends JsonObject, R>(
      token: SessionDocToken<T>,
      update: (draft: T) => R,
      context: Context
    ): Promise<R>
    /** Change several of a plugin's documents in one transaction. */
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
  /** Expose one service of this plugin to other host code, by name. */
  service(name: string, value: unknown): void
  /** Replace an extension this plugin contributed, by name. */
  replaceExtension(extension: Extension): void
  /** Say why the plugin cannot be disabled now. The host refuses the change. */
  disableRefusal(check: () => string | undefined): void
  /** Start background work once the host is ready. Return a disposer to stop it. */
  start(run: SmithPluginStart): void
  /** Cleanup for work started while the plugin declares its contributions. */
  dispose(dispose: SmithPluginDisposer): void
}

/** What the host gives a route of a plugin with one request. */
export type SmithPluginRouteRequest = {
  readonly query: URLSearchParams
  body<T = Record<string, unknown>>(): Promise<T>
  /**
   * The folder that a request names, as an absolute path. A relative folder
   * starts at the folder of the request's agent or draft. Clients hear of
   * git changes in it (`git_changed`) for some minutes.
   */
  folder(path: unknown): Promise<string>
  /** Tell all clients that the plugin changed the repository of a folder. */
  repositoryChanged(folder: string): void
  /** One answer of the default model, with low reasoning. */
  complete(prompt: string): Promise<string>
}

/**
 * An HTTP address of its own, for a plugin that works without an agent. The
 * host answers it with 404 while the plugin is off, so the addresses are
 * known without loading the plugin.
 */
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
