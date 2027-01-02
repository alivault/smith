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
  database?: string
  agentDir?: string
  host?: HostBridge
  isClosed?: () => boolean
}

type Contributions = {
  manifest: SmithPluginManifest
  extensions: Extension[]
  states: Array<Omit<StateProvider, "key">>
  features: AgentFeature[]
  commands: Map<string, SmithPluginCommand>
  services: Map<string, unknown>
  starts: SmithPluginStart[]
  disposers: SmithPluginDisposer[]
  disableRefusal?: () => string | undefined
}

type LoadedPlugin = Contributions & {
  installed: Extension[]
  disposeState: Array<() => void>
}

export class SmithPluginHost {
  readonly #registry: Registry
  readonly #options: HostOptions
  readonly #loaded = new Map<string, LoadedPlugin>()
  readonly #startDisposers: Array<() => void> = []
  #started = false
  #closed = false

  constructor(options: HostOptions) {
    this.#registry = options.registry
    this.#options = { ...options, isClosed: () => this.#closed }
  }

  features(): readonly string[] {
    const loaded = [...this.#loaded.values()]
    return [
      ...new Set([
        ...this.#loaded.keys(),
        ...loaded.flatMap(({ manifest }) => manifest.features ?? []),
      ]),
    ]
  }

  service<T>(name: string): T | undefined {
    for (const { services } of this.#loaded.values())
      if (services.has(name)) return services.get(name) as T
    return undefined
  }

  disableRefusal(pluginId: string): string | undefined {
    return this.#loaded.get(pluginId)?.disableRefusal?.()
  }

  hasCommand(pluginId: string, command: string) {
    return this.#loaded.get(pluginId)?.commands.has(command) === true
  }

  canRead(pluginId: string, command: string) {
    return this.#loaded.get(pluginId)?.commands.get(command)?.readOnly === true
  }

  async load(plugins: readonly SmithPlugin[]) {
    for (const plugin of plugins) {
      if (this.#loaded.has(plugin.manifest.id))
        throw new Error(`Duplicate Smith plugin: ${plugin.manifest.id}`)
      await this.#load(plugin)
    }
  }

  async replace(plugin: SmithPlugin) {
    const previous = this.#loaded.get(plugin.manifest.id)
    await this.#load(plugin)
    if (previous) await disposeAll(previous.disposers)
  }

  async unload(pluginId: string) {
    const plugin = this.#loaded.get(pluginId)
    if (!plugin) return
    this.#uninstall(plugin)
    await disposeAll(plugin.disposers)
  }

  async start() {
    if (this.#started) return
    this.#started = true
    try {
      for (const [pluginId, { starts }] of this.#loaded)
        for (const run of starts) {
          const stop = await run(
            this.#servicesFor(pluginId),
            BACKGROUND_CONTEXT
          )
          if (typeof stop === "function") this.#startDisposers.push(stop)
        }
    } catch (error) {
      this.#stopStarted()
      throw error
    }
  }

  async run(pluginId: string, command: string, input: SmithPluginCommandInput) {
    const entry = this.#loaded.get(pluginId)?.commands.get(command)
    if (!entry)
      throw new Error(`Unknown plugin command: ${pluginId}/${command}`)
    return entry.run(input, this.#servicesFor(pluginId), BACKGROUND_CONTEXT)
  }

  async close() {
    if (this.#closed) return
    this.#closed = true
    this.#stopStarted()
    const loaded = [...this.#loaded.values()]
    for (const plugin of loaded) this.#uninstall(plugin)
    for (const plugin of loaded) await disposeAll(plugin.disposers)
  }

  #uninstall(plugin: LoadedPlugin) {
    for (const extension of plugin.installed)
      this.#registry.uninstall(extension)
    for (const dispose of plugin.disposeState) dispose()
    this.#loaded.delete(plugin.manifest.id)
  }

  async #load(plugin: SmithPlugin) {
    let loaded: LoadedPlugin | undefined
    const contributions = await this.#collect(plugin, (extension) => {
      if (!loaded)
        throw new Error(
          `Plugin ${plugin.manifest.id} cannot replace an extension before it loads`
        )
      this.#replaceExtension(loaded, extension)
    })
    try {
      loaded = this.#install(contributions)
    } catch (error) {
      await disposeAll(contributions.disposers)
      throw error
    }
  }

  async #collect(
    plugin: SmithPlugin,
    replaceExtension: (extension: Extension) => void
  ): Promise<Contributions> {
    const manifest = this.#manifest(plugin.manifest)
    const found: Contributions = {
      manifest,
      extensions: [],
      states: [],
      features: [],
      commands: new Map(),
      services: new Map(),
      starts: [],
      disposers: [],
    }
    await plugin.contribute({
      services: this.#servicesFor(manifest.id),
      extension: (extension) => {
        found.extensions.push(extension)
      },
      state: (provider) => {
        found.states.push(provider)
      },
      agentFeature: (feature) => {
        found.features.push(feature)
      },
      command: (name, command) => {
        if (!PLUGIN_ID.test(name))
          throw new Error(
            `Plugin ${manifest.id} has an invalid command name: ${name}`
          )
        if (found.commands.has(name))
          throw new Error(`Plugin ${manifest.id} adds ${name} twice`)
        found.commands.set(name, command)
      },
      service: (name, value) => {
        if (!PLUGIN_ID.test(name))
          throw new Error(
            `Plugin ${manifest.id} has an invalid service name: ${name}`
          )
        if (found.services.has(name) || this.service(name) !== undefined)
          throw new Error(
            `Plugin ${manifest.id} adds the service ${name} twice`
          )
        found.services.set(name, value)
      },
      replaceExtension,
      disableRefusal: (check) => {
        if (found.disableRefusal)
          throw new Error(`Plugin ${manifest.id} adds a disable refusal twice`)
        found.disableRefusal = check
      },
      start: (run) => {
        found.starts.push(run)
      },
      dispose: (dispose) => {
        found.disposers.push(dispose)
      },
    })
    return found
  }

  #install(contributions: Contributions): LoadedPlugin {
    const { manifest, extensions, states, features } = contributions
    const previous = this.#loaded.get(manifest.id)
    const own = new Set(previous?.installed.map(({ name }) => name))
    const existing = new Map(
      this.#registry
        .snapshot()
        .tools()
        .filter(({ extension }) => !own.has(extension.name))
        .map(({ extension, tool }) => [tool.name, extension.name])
    )
    for (const extension of extensions)
      for (const tool of extension.tools ?? [])
        if (existing.has(tool.name))
          throw new Error(
            `Plugin ${manifest.id} tool ${tool.name} is already registered by ${existing.get(tool.name)}`
          )
    for (const dispose of previous?.disposeState ?? []) dispose()
    const installed: Extension[] = []
    const disposeState: Array<() => void> = []
    try {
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
      throw error
    }
    const kept = new Set(installed.map(({ name }) => name))
    for (const extension of previous?.installed ?? [])
      if (!kept.has(extension.name)) this.#registry.uninstall(extension)
    const loaded = { ...contributions, installed, disposeState }
    this.#loaded.set(manifest.id, loaded)
    return loaded
  }

  #replaceExtension(plugin: LoadedPlugin, extension: Extension) {
    if (this.#closed) return
    const prepared = deferTools(extension)
    const index = plugin.installed.findIndex(
      ({ name }) => name === prepared.name
    )
    if (index < 0)
      throw new Error(
        `Plugin ${plugin.manifest.id} has no extension named ${prepared.name} to replace`
      )
    this.#registry.install(prepared)
    plugin.installed[index] = prepared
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
}

async function disposeAll(disposers: SmithPluginDisposer[]) {
  for (const dispose of disposers.splice(0)) {
    try {
      await dispose()
    } catch (error) {
      console.warn("[smith] plugin cleanup failed:", error)
    }
  }
}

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

export async function conversationIds(harness: Harness) {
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
