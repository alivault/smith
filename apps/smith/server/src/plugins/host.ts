/**
 * The host that loads Smith's built-in plugins and owns their contributions.
 *
 * Plugins are staged before they take effect, so a plugin that fails to load
 * leaves no extension, state provider, or command behind. The context they
 * receive exposes registries and scoped services, never the Harness or the
 * server's service locator.
 */
import { join } from "node:path"

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context"
import type { Context } from "@earendil-works/chord/context"
import type {
  Conversation,
  ConversationDocToken,
  Extension,
  Harness,
  JsonObject,
  Registry,
  SessionDocToken,
  TaskId,
  ToolExecutionResult,
} from "@earendil-works/pi-durable"

import { subagentCommandRefusal } from "../core/coding-tools.ts"
import { deferTools } from "../core/deferred.ts"
import {
  registerAgentFeature,
  type AgentFeature,
} from "../core/agent-features.ts"
import { registerState } from "../core/agent-state.ts"
import {
  agentIdOf,
  conversationOf,
  type HostBridge,
} from "../extensions/host.ts"
import { deniedAction } from "../extensions/util.ts"
import { announcePreview } from "../services/dev-server-url.ts"
import { PLUGIN_ID, validatePluginManifest } from "./manifest.ts"
import type {
  SmithPlugin,
  SmithPluginCommand,
  SmithPluginCommandInput,
  SmithPluginDocs,
  SmithPluginDisposer,
  SmithPluginManifest,
  SmithPluginServices,
  SmithPluginStart,
} from "./contract.ts"
import type { StateProvider } from "./toolkit.ts"

type HostOptions = {
  harness: Harness
  registry: Registry
  settings: () => Readonly<Record<string, unknown>>
  dataDir: string
  /** The durable database; default the one in `dataDir`. */
  database?: string
  /** Pi's agent directory, for plugins that read Pi's configuration. */
  agentDir?: string
  /**
   * Smith's services for plugins that message agents, inspect permissions, or
   * cancel background tasks. Optional for tests that only need storage.
   */
  host?: HostBridge
  /** Whether the host has closed; late readiness listeners are ignored. */
  isClosed?: () => boolean
}

type CommandEntry = {
  command: SmithPluginCommand
  readOnly: boolean
}

export class SmithPluginHost {
  readonly #registry: Registry
  readonly #options: HostOptions
  readonly #extensions: Extension[] = []
  readonly #commands = new Map<string, CommandEntry>()
  readonly #stateDisposers: Array<() => void> = []
  readonly #disposers: Array<SmithPluginDisposer> = []
  readonly #starts: Array<{ pluginId: string; run: SmithPluginStart }> = []
  readonly #startDisposers: Array<() => void> = []
  readonly #features: string[] = []
  readonly #extraFeatures: string[] = []
  readonly #providedServices = new Map<string, unknown>()
  readonly #disableRefusals = new Map<string, () => string | undefined>()
  #started = false
  #closed = false

  constructor(options: HostOptions) {
    this.#registry = options.registry
    this.#options = { ...options, isClosed: () => this.#closed }
  }

  /** The plugin ids the server offers as client features. */
  features(): readonly string[] {
    return [...new Set([...this.#features, ...this.#extraFeatures])]
  }

  /** A service exposed by a loaded plugin, by name. */
  service<T>(name: string): T | undefined {
    return this.#providedServices.get(name) as T | undefined
  }

  /** Why a loaded plugin cannot be disabled now, if it has running work. */
  disableRefusal(pluginId: string): string | undefined {
    return this.#disableRefusals.get(pluginId)?.()
  }

  hasCommand(pluginId: string, command: string) {
    return this.#commands.has(this.#commandKey(pluginId, command))
  }

  /** Whether an HTTP GET may call a plugin command. */
  canRead(pluginId: string, command: string) {
    return (
      this.#commands.get(this.#commandKey(pluginId, command))?.readOnly === true
    )
  }

  async load(plugins: readonly SmithPlugin[]) {
    for (const plugin of plugins) await this.#load(plugin)
  }

  /** Start background work after every plugin has declared its contributions. */
  async start() {
    if (this.#started) return
    this.#started = true
    try {
      for (const { pluginId, run } of this.#starts.splice(0)) {
        const stop = await run(this.#servicesFor(pluginId), BACKGROUND_CONTEXT)
        if (typeof stop === "function") this.#startDisposers.push(stop)
      }
    } catch (error) {
      this.#stopStarted()
      throw error
    }
  }

  async run(pluginId: string, command: string, input: SmithPluginCommandInput) {
    const entry = this.#commands.get(this.#commandKey(pluginId, command))
    if (!entry)
      throw new Error(`Unknown plugin command: ${pluginId}/${command}`)
    return entry.command.run(
      input,
      this.#servicesFor(pluginId),
      BACKGROUND_CONTEXT
    )
  }

  async close() {
    if (this.#closed) return
    this.#closed = true
    this.#stopStarted()
    this.#starts.length = 0
    for (const extension of this.#extensions)
      this.#registry.uninstall(extension)
    this.#extensions.length = 0
    for (const dispose of this.#stateDisposers.splice(0)) dispose()
    for (const dispose of this.#disposers.splice(0)) {
      try {
        await dispose()
      } catch (error) {
        console.warn("[smith] plugin cleanup failed:", error)
      }
    }
    this.#commands.clear()
    this.#features.length = 0
    this.#extraFeatures.length = 0
    this.#providedServices.clear()
    this.#disableRefusals.clear()
  }

  async #load(plugin: SmithPlugin) {
    const manifest = this.#manifest(plugin.manifest)
    if (this.#features.includes(manifest.id))
      throw new Error(`Duplicate Smith plugin: ${manifest.id}`)

    const extensions: Extension[] = []
    const states: Array<Omit<StateProvider, "key">> = []
    const features: Array<AgentFeature> = []
    const commands = new Map<string, SmithPluginCommand>()
    const services = new Map<string, unknown>()
    let disableRefusal: (() => string | undefined) | undefined
    let replaceExtension: ((extension: Extension) => void) | undefined
    const starts: SmithPluginStart[] = []
    const disposers: SmithPluginDisposer[] = []

    await plugin.contribute({
      services: this.#servicesFor(manifest.id),
      extension: (extension) => {
        extensions.push(extension)
      },
      state: (provider) => {
        states.push(provider)
      },
      agentFeature: (feature) => {
        features.push(feature)
      },
      command: (name, command) => {
        if (!PLUGIN_ID.test(name))
          throw new Error(
            `Plugin ${manifest.id} has an invalid command name: ${name}`
          )
        if (commands.has(name))
          throw new Error(`Plugin ${manifest.id} adds ${name} twice`)
        commands.set(name, command)
      },
      service: (name, value) => {
        if (!PLUGIN_ID.test(name))
          throw new Error(
            `Plugin ${manifest.id} has an invalid service name: ${name}`
          )
        if (services.has(name) || this.#providedServices.has(name))
          throw new Error(
            `Plugin ${manifest.id} adds the service ${name} twice`
          )
        services.set(name, value)
      },
      replaceExtension: (extension) => {
        if (!replaceExtension)
          throw new Error(
            `Plugin ${manifest.id} cannot replace an extension before it loads`
          )
        replaceExtension(extension)
      },
      disableRefusal: (check) => {
        if (disableRefusal)
          throw new Error(`Plugin ${manifest.id} adds a disable refusal twice`)
        disableRefusal = check
      },
      start: (run) => {
        starts.push(run)
      },
      dispose: (dispose) => {
        disposers.push(dispose)
      },
    })

    const installed: Extension[] = []
    const disposeState: Array<() => void> = []
    try {
      const existing = new Map(
        this.#registry
          .snapshot()
          .tools()
          .map(({ extension, tool }) => [tool.name, extension.name])
      )
      for (const extension of extensions)
        for (const tool of extension.tools ?? [])
          if (existing.has(tool.name))
            throw new Error(
              `Plugin ${manifest.id} tool ${tool.name} is already registered by ${existing.get(tool.name)}`
            )
      for (const provider of states)
        disposeState.push(registerState({ ...provider, key: manifest.id }))
      for (const feature of features)
        disposeState.push(
          registerAgentFeature({
            ...feature,
            id: `${manifest.id}:${feature.id}`,
          })
        )
      for (const extension of extensions) {
        const prepared = deferTools(extension)
        this.#registry.install(prepared)
        installed.push(prepared)
      }
    } catch (error) {
      for (const dispose of disposeState) dispose()
      for (const extension of installed) this.#registry.uninstall(extension)
      for (const dispose of disposers)
        await Promise.resolve(dispose()).catch((cleanup: unknown) =>
          console.warn("[smith] plugin cleanup failed:", cleanup)
        )
      throw error
    }

    this.#extensions.push(...installed)
    replaceExtension = (extension) => {
      if (this.#closed) return
      const prepared = deferTools(extension)
      const index = installed.findIndex(
        (installedExtension) => installedExtension.name === prepared.name
      )
      if (index < 0)
        throw new Error(
          `Plugin ${manifest.id} has no extension named ${prepared.name} to replace`
        )
      this.#registry.install(prepared)
      const previous = installed[index]!
      installed[index] = prepared
      const globalIndex = this.#extensions.indexOf(previous)
      if (globalIndex >= 0) this.#extensions[globalIndex] = prepared
    }
    this.#stateDisposers.push(...disposeState)
    this.#disposers.push(...disposers)
    for (const [name, command] of commands)
      this.#commands.set(this.#commandKey(manifest.id, name), {
        command,
        readOnly: command.readOnly === true,
      })
    this.#starts.push(...starts.map((run) => ({ pluginId: manifest.id, run })))
    this.#features.push(manifest.id)
    this.#extraFeatures.push(...(manifest.features ?? []))
    for (const [name, value] of services)
      this.#providedServices.set(name, value)
    if (disableRefusal) this.#disableRefusals.set(manifest.id, disableRefusal)
  }

  #stopStarted() {
    for (const stop of this.#startDisposers.splice(0)) stop()
  }

  #servicesFor(pluginId: string) {
    return createPluginServices(this.#options, pluginId)
  }

  #manifest(manifest: SmithPluginManifest) {
    validatePluginManifest(manifest)
    return manifest
  }

  #commandKey(pluginId: string, command: string) {
    return `${pluginId}:${command}`
  }
}

/** The services that a built-in plugin receives, with its host capabilities. */
export function createPluginServices(
  options: HostOptions,
  pluginId = ""
): SmithPluginServices {
  const { harness, host } = options
  const current = () => {
    const found = host?.current
    if (!found) throw new Error("Smith services are not ready")
    return found
  }
  const terminalKeys = [
    "spawnJob",
    "releaseJobOutput",
    "jobRunning",
    "stopJob",
    "jobTerminalId",
    "readText",
    "writeForAgent",
    "device",
    "agentShells",
    "adoptJob",
    "forgetJob",
    "stats",
    "jobPid",
    "dropUnadoptedJobs",
  ] as const satisfies readonly (keyof SmithPluginServices["terminals"])[]
  const terminals = Object.fromEntries(
    terminalKeys.map((name) => [
      name,
      (...args: unknown[]) => {
        const target = current().terminals
        const method = target[name] as (...args: unknown[]) => unknown
        return method.apply(target, args)
      },
    ])
  ) as unknown as SmithPluginServices["terminals"]
  const services: SmithPluginServices = {
    dataDir: options.dataDir,
    database: options.database ?? join(options.dataDir, "smith.sqlite"),
    agentDir: options.agentDir ?? "",
    settings: {
      get: (key) => options.settings()[key],
    },
    config: {
      get: () => {
        const config = options.settings().pluginConfig
        if (!config || typeof config !== "object") return {}
        const own = (config as Record<string, unknown>)[pluginId]
        return own && typeof own === "object"
          ? (own as Record<string, never>)
          : {}
      },
    },
    conversations: {
      ids: () => conversationIds(harness),
      onEntry: (listener) => {
        const observation = harness.observeCommits({
          advance: (publication) => {
            for (const change of publication.changes) {
              if (change.type !== "entry") continue
              try {
                listener(change.value)
              } catch (error) {
                console.warn(`[smith] plugin ${pluginId}:`, error)
              }
            }
          },
          end: () => {},
        })
        return () => observation.detach()
      },
    },
    ready: async (context) => {
      if (host) await host.ready(context?.abortSignal)
      return services
    },
    get stopping() {
      return host?.stopping ?? false
    },
    get retiring() {
      const disabled = options.settings().disabledPlugins
      return Array.isArray(disabled) && disabled.some((id) => id === pluginId)
    },
    onReady: (listener) => {
      host?.onReady(async () => {
        if (options.isClosed?.()) return
        await listener()
      })
    },
    agents: {
      current: (id) => host?.current?.agents.current(id) ?? id,
      has: (id): id is string => Boolean(id && host?.current?.agents.has(id)),
      meta: (id) => {
        const agents = host?.current?.agents
        if (!agents) throw new Error("Smith agents are not ready")
        return agents.meta(id)
      },
      isBusy: (id) => host?.current?.agents.isBusy(id) ?? false,
      list: (filter) => host?.current?.agents.list(filter) ?? [],
      subagents: (id) => host?.current?.agents.subagents(id) ?? [],
      descendants: (id) => host?.current?.agents.descendants(id) ?? [],
      stateChanged: (id) =>
        host?.current?.agents.extensionStateChanged(id, pluginId),
      archivedAgents: () => host?.current?.agents.archivedAgents() ?? [],
      notify: async (conversationId, text, requestId, context) => {
        if (!host) throw new Error("This plugin host cannot message agents")
        const services = await host.ready(context.abortSignal)
        const current =
          services.agents.current(agentIdOf(conversationId)) ??
          agentIdOf(conversationId)
        const target = await services.harness.conversation(
          conversationOf(current),
          context
        )
        if (!target) return
        await target.submit(
          { type: "input", content: text, requestId, whenBusy: "steer" },
          context
        )
      },
      actionDenied: async (
        conversationId,
        action
      ): Promise<ToolExecutionResult | undefined> =>
        host ? deniedAction(host, conversationId, action) : undefined,
      commandRefusal: (conversationId, command, cwd) =>
        subagentCommandRefusal(host, conversationId, command, cwd),
    },
    terminals,
    get browser() {
      return host?.current?.browser
    },
    get userTabs() {
      return host?.current?.userTabs
    },
    get originals() {
      return host?.current?.originals
    },
    preview: {
      announce: async (conversationId, cwd, url, source, context) => {
        if (!host) return false
        const found = await host.ready(context?.abortSignal)
        return announcePreview(found, conversationId, cwd, url, source)
      },
    },
    tasks: {
      cancel: async (taskId, context) => {
        await harness.abortTask(Number(taskId) as unknown as TaskId, context)
      },
    },
    documents: {
      read: (token, conversationId, context) =>
        harness.snapshot(token, conversationId, context),
      readSession: (token, context) => harness.snapshot(token, context),
      update: (token, conversationId, update, context) =>
        updateDocument(harness, token, conversationId, update, context),
      updateSession: (token, update, context) =>
        updateSessionDocument(harness, token, update, context),
      transaction: (run, context) =>
        harness.commit(async (transaction) => {
          const docs = {
            doc: (token: unknown, conversationId?: unknown) =>
              conversationId === undefined
                ? transaction.doc(token as never)
                : transaction.doc(token as never, conversationId as never),
          } as unknown as SmithPluginDocs
          return run(docs)
        }, context),
    },
  }
  return services
}

async function conversationIds(harness: Harness) {
  const ids = new Set<string>()
  let cursor: Parameters<Conversation["entries"]>[2]
  do {
    const page = await harness.commit(
      (tx) => tx.scanConversations({}, 500, cursor),
      BACKGROUND_CONTEXT
    )
    for (const record of page.items) ids.add(String(record.id))
    cursor = page.next
  } while (cursor)
  return ids
}

async function updateDocument<T extends JsonObject, R>(
  harness: Harness,
  token: ConversationDocToken<T>,
  conversationId: Parameters<SmithPluginServices["documents"]["update"]>[1],
  update: (draft: T) => R,
  context: Parameters<SmithPluginServices["documents"]["update"]>[3]
): Promise<R> {
  return harness.commit(async (transaction) => {
    const draft = await transaction.doc(token, conversationId)
    return update(draft as unknown as T)
  }, context)
}

async function updateSessionDocument<T extends JsonObject, R>(
  harness: Harness,
  token: SessionDocToken<T>,
  update: (draft: T) => R,
  context: Context
): Promise<R> {
  return harness.commit(async (transaction) => {
    const draft = await transaction.doc(token)
    return update(draft as unknown as T)
  }, context)
}
