import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"

import type { Profile } from "./profiles.ts"

export type Transport = "auto" | "sse" | "websocket" | "websocket-cached"
export type CacheRetention = "standard" | "long"

export type SmithSettingsData = {
  hideThinkingBlock: boolean
  transport: Transport
  cacheRetention: CacheRetention
  scratchSpillKb: number
  worktreeCopy: string[]
  maxSubagents: number
  maxSubagentDepth: number
  notifyTurnDone: boolean
  notifyNeedsInput: boolean
  silencePhoneAtComputer: boolean
  ntfyUrl: string
  publicUrl: string
  browserHeadless: boolean
  disabledPlugins: string[]
  enabledExternalPlugins: string[]
  pluginConfig: Record<string, Record<string, unknown>>
  profiles: Record<string, Omit<Profile, "name">>
  compactAtTokens: number
}

export const DEFAULT_SETTINGS: SmithSettingsData = {
  hideThinkingBlock: false,
  transport: "auto",
  cacheRetention: "standard",
  scratchSpillKb: 0,
  worktreeCopy: [".env*"],
  maxSubagents: 6,
  maxSubagentDepth: 3,
  notifyTurnDone: true,
  notifyNeedsInput: true,
  silencePhoneAtComputer: true,
  ntfyUrl: "",
  publicUrl: "",
  browserHeadless: true,
  disabledPlugins: [],
  enabledExternalPlugins: [],
  pluginConfig: {},
  profiles: {},
  compactAtTokens: 0,
}

const LEGACY_PLUGIN_SETTINGS = [
  { from: "jobMemoryHigh", plugin: "jobs", key: "jobMemoryHigh" },
  { from: "jobMemoryMax", plugin: "jobs", key: "jobMemoryMax" },
] as const

export class SmithSettings {
  readonly #file: string
  #data: SmithSettingsData

  constructor(file: string) {
    this.#file = file
    let stored: Partial<SmithSettingsData> = {}
    try {
      stored = JSON.parse(
        readFileSync(file, "utf8")
      ) as Partial<SmithSettingsData>
    } catch {}
    const data = { ...DEFAULT_SETTINGS, ...stored }
    const legacy = stored as Record<string, unknown>
    let migrated = false
    const pluginConfig = { ...data.pluginConfig }
    for (const entry of LEGACY_PLUGIN_SETTINGS) {
      if (!(entry.from in legacy)) continue
      migrated = true
      delete (data as Record<string, unknown>)[entry.from]
      const value = legacy[entry.from]
      if (typeof value !== "string" || !value) continue
      const config = { ...pluginConfig[entry.plugin] }
      if (!(entry.key in config)) config[entry.key] = value
      pluginConfig[entry.plugin] = config
    }
    if (migrated) data.pluginConfig = pluginConfig
    this.#data = data
    if (migrated) this.#write()
  }

  get data(): Readonly<SmithSettingsData> {
    return this.#data
  }

  update(change: Partial<SmithSettingsData>) {
    this.#data = { ...this.#data, ...change }
    this.#write()
  }

  #write() {
    mkdirSync(dirname(this.#file), { recursive: true })
    const temporary = `${this.#file}.tmp`
    writeFileSync(temporary, JSON.stringify(this.#data, null, 2))
    renameSync(temporary, this.#file)
  }
}
