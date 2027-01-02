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
import { PrivateFolders } from "./no-project.ts"
import { ResourceCache } from "./resources.ts"
import { SmithSettings } from "./settings.ts"
import { SidebarState } from "./sidebar-state.ts"
import { SmithPluginHost } from "../plugins/host.ts"
import { builtinPlugins, pluginEnabled } from "../plugins/index.ts"
import { LivePlugins } from "../plugins/external/live.ts"
import type { InstalledPlugin } from "../plugins/installed.ts"
import {
  keepingOriginals,
  OriginalImages,
} from "../services/original-images.ts"
import { Thumbnails } from "../services/thumbnails.ts"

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
  readonly sidebar: SidebarState
  readonly agentDir: string
  readonly privateFolders: PrivateFolders
  readonly plugins: SmithPluginHost
  readonly builtinPlugins: readonly InstalledPlugin[]
  readonly livePlugins: LivePlugins
  readonly originals?: OriginalImages
  readonly thumbnails?: Thumbnails
  piSettings(): SettingsManager
  savePiDefaults(change: PiDefaults): Promise<void>
  compactionPolicy(model: {
    provider: string
    modelId: string
  }): CompactionPolicy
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
    if (Date.now() - piSettingsLoadedAt > 10_000) {
      piSettings = SettingsManager.create(homedir(), agentDir)
      piSettingsLoadedAt = Date.now()
    }
    return piSettings
  }
  const savePiDefaults = async (change: PiDefaults) => {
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
  const privateFolders = new PrivateFolders(paths.dataDir)
  registry.install(createPromptExtension(resources, privateFolders))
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
    progress: { persistWithinMs: 0 },
  }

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
  const plugins = new SmithPluginHost({
    harness,
    registry,
    settings: () => ({ ...settings.data }),
    dataDir: paths.dataDir,
    database: paths.database,
    agentDir,
    host,
  })
  const livePlugins = new LivePlugins({
    dataDir: paths.dataDir,
    host: plugins,
    builtinIds: builtinPlugins.map(({ manifest }) => manifest.id),
    isEnabled: (id) => settings.data.enabledExternalPlugins.includes(id),
  })
  try {
    await plugins.load(
      builtinPlugins
        .filter((entry) => pluginEnabled(entry, settings.data))
        .map((entry) => entry.plugin)
    )
    await livePlugins.open()
    await plugins.start()
  } catch (error) {
    livePlugins.close()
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
    privateFolders,
    plugins,
    builtinPlugins,
    livePlugins,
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
      livePlugins.close()
      await livePlugins.settled()
      await plugins.close()
      await harness.close(BACKGROUND_CONTEXT)
    },
  }
}
