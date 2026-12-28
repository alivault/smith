/**
 * The agent runtime: one durable Harness on Smith's SQLite database, with Pi's
 * model catalog and credentials, and the extensions every agent runs with.
 */
import { mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context"
import { CodemodeSandbox } from "@earendil-works/pi-codemode"
import type { ModelThinkingLevel } from "@earendil-works/pi-ai"
import {
  getAgentDir,
  ModelRuntime,
  SettingsManager,
} from "@earendil-works/pi-coding-agent"
import {
  type CompactionPolicy,
  type CompactionSettings,
  createRegistry,
  Harness,
  type HarnessOptions,
  type HarnessSettings,
  type Registry,
} from "@earendil-works/pi-durable"
import { createCodemodeExtension } from "@earendil-works/pi-durable/codemode"
import { createNodePhotonImages } from "@earendil-works/pi-durable/images/node"
import { MemoryStorage } from "@earendil-works/pi-durable/storage/memory"
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node"

import type { ServerPaths } from "../config.ts"
import type { HostBridge } from "../extensions/host.ts"
import { createSmithExtensions } from "../extensions/index.ts"
import { createPromptExtension } from "../extensions/prompt.ts"
import { deferTools } from "./deferred.ts"
import { createSmithCodingTools } from "./coding-tools.ts"
import { executionEnv } from "./env.ts"
import { compactionSettings, modelCompactionPolicy } from "./compaction.ts"
import { ResourceCache } from "./resources.ts"
import { SmithSettings } from "./settings.ts"
import { SidebarState } from "./sidebar-state.ts"
import { SmithPluginHost } from "../plugins/host.ts"
import { installedPlugins, pluginEnabled } from "../plugins/index.ts"
import type { InstalledPlugin } from "../plugins/installed.ts"
import {
  keepingOriginals,
  OriginalImages,
} from "../services/original-images.ts"
import { Thumbnails } from "../services/thumbnails.ts"

/**
 * Tokens of tool declarations in the `codemode` prompt section. Zero: the
 * model already has every tool's schema as a tool definition, and scripts
 * look up the others with `api()`.
 */
const CODEMODE_INLINE_BUDGET = 0

export type PiDefaults = {
  model?: { provider: string; modelId: string }
  thinkingLevel?: ModelThinkingLevel
}

export type Runtime = {
  readonly harness: Harness
  readonly models: ModelRuntime
  readonly registry: Registry
  readonly resources: ResourceCache
  readonly settings: SmithSettings
  /** The sidebar layout that all devices share. */
  readonly sidebar: SidebarState
  readonly agentDir: string
  /** The built-in plugins loaded for this server. */
  readonly plugins: SmithPluginHost
  /** Every plugin installed for this machine, loaded or not. */
  readonly pluginCatalog: readonly InstalledPlugin[]
  /** Why an enabled external plugin did not load, by plugin id. */
  readonly pluginErrors: ReadonlyMap<string, string>
  /** Full-size originals of the images that the model gets smaller. */
  readonly originals?: OriginalImages
  /** Small versions of images; absent without an image processor. */
  readonly thumbnails?: Thumbnails
  /** Pi's global settings: default model, thinking level, compaction, retry. */
  piSettings(): SettingsManager
  /** Save the model and thinking level of new agents, for Pi and Smith. */
  savePiDefaults(change: PiDefaults): Promise<void>
  /** The compaction policy that the harness uses for a model. */
  compactionPolicy(model: {
    provider: string
    modelId: string
  }): CompactionPolicy
  /**
   * A Harness like `harness`, but in memory and empty: for a preview of a new
   * agent, without a write to the database. Close it after use.
   */
  openPreviewHarness(): Promise<Harness>
  close(): Promise<void>
}

export async function openRuntime(
  paths: ServerPaths,
  host: HostBridge
): Promise<Runtime> {
  mkdirSync(paths.dataDir, { recursive: true })
  const agentDir = getAgentDir()
  const settings = new SmithSettings(paths.settingsFile)
  const sidebar = new SidebarState(paths.sidebarFile)

  let piSettings = SettingsManager.create(homedir(), agentDir)
  let piSettingsLoadedAt = Date.now()
  const currentPiSettings = () => {
    // Pi's settings file may change while Smith runs; reread it now and then.
    if (Date.now() - piSettingsLoadedAt > 10_000) {
      piSettings = SettingsManager.create(homedir(), agentDir)
      piSettingsLoadedAt = Date.now()
    }
    return piSettings
  }
  const savePiDefaults = async (change: PiDefaults) => {
    // The file as it is now: Pi, or the user, can have changed it.
    const next = SettingsManager.create(homedir(), agentDir)
    if (change.model)
      next.setDefaultModelAndProvider(
        change.model.provider,
        change.model.modelId
      )
    if (change.thinkingLevel) next.setDefaultThinkingLevel(change.thinkingLevel)
    await next.flush()
    const [failed] = next.drainErrors()
    if (failed) throw failed.error
    piSettings = next
    piSettingsLoadedAt = Date.now()
  }

  const models = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: join(agentDir, "models.json"),
    allowModelNetwork: true,
  })

  const resources = new ResourceCache(agentDir)
  const registry = createRegistry()
  const images = await createNodePhotonImages().catch((error: unknown) => {
    console.warn("[smith] image processing is unavailable:", error)
    return undefined
  })
  const originals = new OriginalImages(join(paths.dataDir, "images"))
  registry.install(
    createSmithCodingTools({
      ...(images ? { images: keepingOriginals(images, originals) } : {}),
      shellPrefix: () => currentPiSettings().getShellCommandPrefix(),
      host,
    })
  )
  // The prompt extension comes before the extensions with prompt sections,
  // so the preamble starts the system prompt.
  registry.install(createPromptExtension(resources))
  registry.install(
    deferTools(
      createCodemodeExtension({
        sandbox: new CodemodeSandbox({ memoryLimitBytes: 256 * 1024 * 1024 }),
        inlineBudget: CODEMODE_INLINE_BUDGET,
      })
    )
  )
  const smith = createSmithExtensions({
    host,
    dataDir: paths.dataDir,
  })
  for (const extension of smith.extensions)
    registry.install(deferTools(extension))
  const harnessSettings: HarnessSettings = {
    get stream() {
      const data = settings.data
      return {
        ...(data.transport !== "auto" ? { transport: data.transport } : {}),
        cacheRetention:
          data.cacheRetention === "long"
            ? ("long" as const)
            : ("short" as const),
      }
    },
    get retry() {
      const retry = currentPiSettings().getRetrySettings()
      return {
        enabled: retry.enabled,
        maxRetries: retry.maxRetries,
        baseDelayMs: retry.baseDelayMs,
      }
    },
    get compaction() {
      return currentCompaction()
    },
    get steeringMode() {
      return currentPiSettings().getSteeringMode()
    },
    get followUpMode() {
      return currentPiSettings().getFollowUpMode()
    },
    toolExecution: "parallel",
    // Smith follows live answers and tool output through `observeCommits()`,
    // which sees a commit only once it is stored. Store progress at once, as
    // before pi-durable 1.5, so streaming stays live in the client.
    progress: { persistWithinMs: 0 },
  }

  // The settings have an override for each model, so build them again only
  // when an input changes, or now and then for changes in the model catalog.
  let compaction:
    | {
        value: CompactionSettings
        pi: SettingsManager
        compactAt: number
        at: number
      }
    | undefined
  function currentCompaction() {
    const pi = currentPiSettings()
    const compactAt = settings.data.compactAtTokens
    if (
      compaction?.pi !== pi ||
      compaction.compactAt !== compactAt ||
      Date.now() - compaction.at > 10_000
    ) {
      compaction = {
        value: compactionSettings(
          (model) => pi.getCompactionSettings(model),
          models.getModels(),
          compactAt
        ),
        pi,
        compactAt,
        at: Date.now(),
      }
    }
    return compaction.value
  }

  const harnessOptions: HarnessOptions = {
    models,
    registry,
    settings: harnessSettings,
    env: ({ cwd }) => executionEnv(cwd),
    onReport: (error) => console.warn("[smith] durable report:", error),
  }
  const storage = await openNodeSqliteStorage(paths.database)
  const harness = await Harness.open(
    storage,
    harnessOptions,
    BACKGROUND_CONTEXT
  )
  const pluginCatalog = await installedPlugins(paths.dataDir)
  const plugins = new SmithPluginHost({
    harness,
    registry,
    settings: () => ({ ...settings.data }),
    dataDir: paths.dataDir,
    database: paths.database,
    agentDir,
    host,
  })
  const pluginErrors = new Map<string, string>()
  try {
    for (const entry of pluginCatalog) {
      if (!pluginEnabled(entry, settings.data)) continue
      try {
        await plugins.load([entry.plugin])
      } catch (error) {
        // Smith cannot run without a sound built-in plugin. An external one
        // must not keep Smith, and the setting that turns it off, from starting.
        if (entry.source === "builtin") throw error
        const message = error instanceof Error ? error.message : String(error)
        pluginErrors.set(entry.manifest.id, message)
        console.warn(
          `[smith] could not load the external plugin ${entry.manifest.id}: ${message}`
        )
      }
    }
    await plugins.start()
  } catch (error) {
    await plugins.close().catch(() => {})
    await harness.close(BACKGROUND_CONTEXT).catch(() => {})
    throw error
  }

  return {
    harness,
    models,
    registry,
    resources,
    settings,
    sidebar,
    agentDir,
    plugins,
    pluginCatalog,
    pluginErrors,
    originals,
    ...(images
      ? {
          thumbnails: new Thumbnails(images, join(paths.dataDir, "thumbnails")),
        }
      : {}),
    piSettings: currentPiSettings,
    savePiDefaults,
    compactionPolicy: (model) =>
      modelCompactionPolicy(currentCompaction(), model),
    openPreviewHarness: () =>
      Harness.open(new MemoryStorage(), harnessOptions, BACKGROUND_CONTEXT),
    async close() {
      await plugins.close()
      await harness.close(BACKGROUND_CONTEXT)
    },
  }
}
