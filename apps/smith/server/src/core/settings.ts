/**
 * Smith's own settings, in `~/.smith/settings.json`. Model defaults, compaction,
 * and retry come from Pi's settings instead, so Smith and Pi agree. Only the
 * fixed compaction level (`compactAtTokens`) is Smith's, because Pi has none.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"

import type { Profile } from "./profiles.ts"

export type Transport = "auto" | "sse" | "websocket" | "websocket-cached"
export type CacheRetention = "standard" | "long"

export type SmithSettingsData = {
  hideThinkingBlock: boolean
  transport: Transport
  cacheRetention: CacheRetention
  /** Save tool output larger than this many KB to the scratchpad; 0 is off. */
  scratchSpillKb: number
  /** Files that git ignores which a new worktree gets a copy of, such as `.env*`. */
  worktreeCopy: string[]
  /** Working subagents that one agent may have. */
  maxSubagents: number
  /** How deep `spawn_subagent` may nest. */
  maxSubagentDepth: number
  /** Notify devices when an agent finishes its turn. */
  notifyTurnDone: boolean
  /** Notify devices when the agent asks a question. */
  notifyNeedsInput: boolean
  /**
   * Send no push (Web Push, APNs, ntfy) while the user works in Smith on a
   * computer, where the page shows its own notice (services/presence.ts).
   */
  silencePhoneAtComputer: boolean
  /** An ntfy topic URL that gets the same notifications; empty is off. */
  ntfyUrl: string
  /** The address of Smith for links in notifications, for example a Tailscale URL. */
  publicUrl: string
  /** Run the durable browser without a window. */
  browserHeadless: boolean
  /** Plugin ids not loaded by the host. They stay installed for a later start. */
  disabledPlugins: string[]
  /** External plugins the user turned on. They are off until then. */
  enabledExternalPlugins: string[]
  /** Per-plugin configuration values, validated by the plugin host. */
  pluginConfig: Record<string, Record<string, unknown>>
  /** The user's tool profiles, added to the built-in ones by name. */
  profiles: Record<string, Omit<Profile, "name">>
  /**
   * Compact a conversation when its context is above this many tokens, on every
   * model with a larger window. 0 keeps Pi's threshold near the full window.
   */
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

/** Plugin settings that older Smith versions kept at the top level. */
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
    } catch {
      // No settings yet.
    }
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
