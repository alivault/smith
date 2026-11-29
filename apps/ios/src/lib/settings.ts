/**
 * The settings of a machine's Smith, like the web's Settings dialog:
 * agent settings (`/api/settings/agent`), Pi performance, providers, MCP
 * servers, tool profiles, and resources. They are on the server, so they
 * are the same on all devices; the app's own settings are in `prefs.ts`.
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import { Alert } from "react-native"

import { apiGet, apiPost } from "./api"
import { contextIds, useServer } from "./server"

export type AgentSettings = {
  notifyTurnDone: boolean
  notifyNeedsInput: boolean
  ntfyUrl: string
  publicUrl: string
  browserHeadless: boolean
  scratchSpillKb: number
  maxSubagents: number
  maxSubagentDepth: number
  worktreeCopy: string[]
  jobMemoryHigh: string
  jobMemoryMax: string
  compactAtTokens: number
}

export type Performance = {
  transport: "auto" | "sse" | "websocket" | "websocket-cached"
  cacheRetention: "standard" | "long"
}

export type Provider = {
  id: string
  name: string
  authType: "oauth" | "api_key"
  configured: boolean
}

export type McpServer = {
  name: string
  connected: boolean
  toolCount: number
  error?: string
  transport: "http" | "stdio"
  needsAuth: boolean
  signedIn: boolean
}

export type ToolProfile = {
  name: string
  description?: string
  removeTools?: string[]
  extensions?: string[]
  loadTools?: string[]
  bash?: string
  instructions?: string
  builtin?: boolean
}

export type Resources = {
  machine: { total: number; free: number }
  server: { pid: number; rss: number; heapUsed: number; uptime: number }
  terminals: {
    backend: string
    shells: number
    jobs: number
    exited: number
    screens: number
    backlogBytes: number
  }
  jobs: Array<{
    id: string
    name: string
    command: string
    startedAt: number
    pid?: number
    /** The job and its processes, in bytes. */
    memory?: number
    processes: number
    agentPath?: string
    agentTitle?: string
  }>
  browser: { contexts: number; running: boolean; rss: number }
}

export const TRANSPORT_LABELS: Record<Performance["transport"], string> = {
  auto: "Auto",
  sse: "SSE",
  websocket: "WebSocket",
  "websocket-cached": "Cached WebSocket",
}

/** "200k" or "1.5M" as tokens; empty is 0. Undefined when not a count. */
export function parseTokenCount(value: string) {
  const match = /^(\d+(?:\.\d+)?)\s*([km]?)$/i.exec(value.trim())
  if (!value.trim()) return 0
  if (!match) return undefined
  const unit = match[2]?.toLowerCase()
  const factor = unit === "m" ? 1_000_000 : unit === "k" ? 1_000 : 1
  return Math.round(Number(match[1]) * factor)
}

export function formatTokenCount(value: number) {
  if (value <= 0) return ""
  if (value % 1_000_000 === 0) return `${value / 1_000_000}M`
  if (value % 1_000 === 0) return `${value / 1_000}k`
  return String(value)
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  const units = ["KB", "MB", "GB", "TB"]
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`
}

export function settingsApi(server: string, context: string) {
  const query = { context }
  return {
    agent: () => apiGet<AgentSettings>(server, "/api/settings/agent", query),
    saveAgent: (change: Partial<AgentSettings>) =>
      apiPost<AgentSettings>(server, "/api/settings/agent", change, query),
    performance: () =>
      apiGet<Performance>(server, "/api/settings/performance", query),
    savePerformance: (change: Partial<Performance>) =>
      apiPost<Performance>(server, "/api/settings/performance", change, query),
    providers: () =>
      apiGet<{ oauthProviders: Provider[]; apiKeyProviders: Provider[] }>(
        server,
        "/api/auth/providers",
        query
      ),
    setApiKey: (provider: string, key: string) =>
      apiPost(server, "/api/auth/api-key", { provider, key }, query),
    login: (provider: string) =>
      apiPost(server, "/api/auth/oauth", { provider }, query),
    logout: (provider: string) =>
      apiPost(server, "/api/auth/logout", { provider }, query),
    mcpServers: () =>
      apiGet<{ servers: McpServer[] }>(server, "/api/mcp/servers", query),
    mcpReload: () =>
      apiPost<{ servers: McpServer[] }>(server, "/api/mcp/reload", {}, query),
    mcpAction: (name: string, action: "auth" | "reconnect" | "signout") =>
      apiPost<{ authorized?: boolean; authorizationUrl?: string }>(
        server,
        `/api/mcp/${encodeURIComponent(name)}/${action}`,
        {},
        query
      ),
    profiles: () =>
      apiGet<{ profiles: ToolProfile[] }>(server, "/api/profiles", query),
    resources: () => apiGet<Resources>(server, "/api/resources", query),
    pushDevices: () =>
      apiGet<{
        devices: Array<{
          endpoint: string
          label?: string
          origin?: string
          addedAt: number
        }>
      }>(server, "/api/push/devices", query),
    removePushDevice: (endpoint: string) =>
      apiPost(server, "/api/push/unsubscribe", { endpoint }, query),
    pushTest: () =>
      apiPost<{ delivered?: number }>(server, "/api/push/test", {}, query),
  }
}

/** The settings API of the shown machine. */
export function useSettingsApi() {
  const { server, installId } = useServer()
  return useMemo(
    () => settingsApi(server, contextIds(installId).list),
    [server, installId]
  )
}

function errorText(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason)
}

/** Load a value of the server; `reload` loads it again. */
export function useServerValue<T>(load: () => Promise<T>) {
  const [value, setValue] = useState<T>()
  const [error, setError] = useState<string>()
  const reload = useCallback(
    () =>
      load()
        .then((next) => {
          setValue(next)
          setError(undefined)
        })
        .catch((reason: unknown) => setError(errorText(reason))),
    [load]
  )
  useEffect(() => {
    void reload()
  }, [reload])
  return { value, setValue, error, reload }
}

/** The agent settings of the shown machine, with a save that shows errors. */
export function useAgentSettings() {
  const api = useSettingsApi()
  const load = useCallback(() => api.agent(), [api])
  const { value, setValue, error, reload } = useServerValue(load)
  const save = useCallback(
    async (change: Partial<AgentSettings>) => {
      try {
        setValue(await api.saveAgent(change))
        return true
      } catch (reason) {
        Alert.alert("Could Not Save", errorText(reason))
        return false
      }
    },
    [api, setValue]
  )
  return { settings: value, error, reload, save }
}
