/**
 * The agent calls of the conversation screen. Each call names the viewer
 * context and the agent in the query, as the web client does.
 */
import { apiDelete, apiGet, apiPost, buildUrl } from "./api"
import type { ConversationItem, PromptImage } from "./types"

export type StreamingBehavior = "steer" | "followUp"

export type TreeEntry = {
  id: string
  parentId?: string | null
  timestamp?: string
  type: string
  message?: {
    role?: string
    text?: string
    toolCalls?: Array<{ name?: string; preview?: string }>
    toolName?: string
    command?: string
  }
  summary?: string
  label?: string
  text?: string
}

export type TreeNode = {
  entry: TreeEntry
  label?: string
  streaming?: boolean
}

export type ForkMessage = { entryId: string; text: string }

export function agentApi(server: string, context: string, agentPath: string) {
  const query = { context, agent: agentPath }
  // Fork and clone select the new agent in the context of the request. Use
  // a context of its own, so this screen's stream stays on its agent.
  const opsQuery = { context: `${context}-ops`, agent: agentPath }
  const post = <T = { ok: boolean }>(path: string, body: unknown = {}) =>
    apiPost<T>(server, path, body, query)
  const get = <T>(path: string, extra: Record<string, string> = {}) =>
    apiGet<T>(server, path, { ...query, ...extra })
  return {
    prompt(
      message: string,
      images: PromptImage[] = [],
      streamingBehavior?: StreamingBehavior
    ) {
      return post<{ queued?: boolean; pendingId?: string }>("/api/prompt", {
        message,
        images: images.map(({ mimeType, data }) => ({ mimeType, data })),
        clientRequestId: `${Date.now().toString(36)}-${Math.random()
          .toString(36)
          .slice(2, 8)}`,
        ...(streamingBehavior ? { streamingBehavior } : {}),
      })
    },
    abort: () => post("/api/abort"),
    setModel: (provider: string, modelId: string) =>
      post("/api/model", { provider, modelId }),
    setThinking: (level: string) => post("/api/thinking", { level }),
    slash: (name: string, args = "") =>
      post<{ compacted?: boolean }>("/api/slash-command", { name, args }),
    removePending: (pendingId: string) =>
      post("/api/pending-message/remove", { pendingId }),
    startQueue: () => post("/api/pending-messages/start"),
    holdQueue: () => post("/api/pending-messages/hold"),
    editQueue: (
      pendingMessages: Array<{
        pendingId?: string
        text?: string
        streamingBehavior?: StreamingBehavior
      }>,
      removedPendingIds: string[] = [],
      resume = true
    ) =>
      post("/api/pending-messages/reorder", {
        pendingMessages,
        removedPendingIds,
        resume,
      }),
    answer: (
      questionId: string,
      value: string | string[] | Record<string, string>
    ) => post("/api/agent/answer", { questionId, value, images: [] }),
    rename: (name: string) =>
      apiPost(server, "/api/agent/rename", { path: agentPath, name }, query),
    clone: () =>
      apiPost<{ agentFile: string }>(server, "/api/agent/clone", {}, opsQuery),
    forkMessages: () => get<{ messages: ForkMessage[] }>("/api/agent/fork"),
    fork: (entryId: string) =>
      apiPost<{ agentFile: string }>(
        server,
        "/api/agent/fork",
        { entryId },
        opsQuery
      ),
    tree: () =>
      get<{ nodes: TreeNode[]; leafId?: string | null }>("/api/agent/tree"),
    /** Set or clear (no label) the label of a tree entry; returns the tree. */
    setTreeLabel: (entryId: string, label?: string) =>
      post<{ nodes: TreeNode[]; leafId?: string | null }>(
        "/api/agent/tree/label",
        { entryId, ...(label ? { label } : {}) }
      ),
    navigate: (targetId: string) =>
      post<{ editorText?: string }>("/api/agent/tree", { targetId }),
    history: (before: number, limit = 50) =>
      get<{ offset: number; items: ConversationItem[] }>("/api/agent/history", {
        before: String(before),
        limit: String(limit),
      }),
    setHideThinking: (hide: boolean) =>
      apiPost(server, "/api/settings/hide-thinking", { hide }),
    // The Agent panel (`/api/agent/extensions` and its actions).
    extensions: () =>
      get<{ agentId: string; state: Record<string, unknown> }>(
        "/api/agent/extensions"
      ),
    todo: (body: Record<string, unknown>) => post("/api/agent/todo", body),
    stopJob: (jobId: string) => post("/api/agent/job/stop", { jobId }),
    jobLog: (jobId: string, tail = 800) =>
      get<{ text: string }>("/api/agent/job/log", {
        jobId,
        tail: String(tail),
      }),
    cancelTimer: (id: string) => post("/api/agent/timer/cancel", { id }),
    stopAgent: (path: string) =>
      apiPost(server, "/api/abort", {}, { context, agent: path }),
    scratch: (id: string) =>
      get<{ text: string }>("/api/agent/scratch", { id }),
    deleteScratch: (id: string | "all") =>
      apiDelete(
        server,
        "/api/agent/scratch",
        id === "all" ? { ...query, all: "1" } : { ...query, id }
      ),
    instruction: (path: string) =>
      get<{ text: string }>("/api/agent/instructions", { path }),
    systemPrompt: () =>
      get<{
        sections: Array<{ id: string; title: string; text: string }>
        tokens?: {
          parts?: Record<string, { tokens: number }>
          prompt?: { tokens: number }
          tools?: {
            total?: { tokens: number }
            items?: Array<{ name: string; tokens: number }>
          }
          total?: { tokens: number }
        }
      }>("/api/agent/system-prompt"),
    profiles: () =>
      get<{
        profiles: Array<{ name: string; description?: string }>
        current: string
      }>("/api/profiles"),
    setProfile: (profile: string) => post("/api/agent/profile", { profile }),
    browserSocketUrl: () =>
      buildUrl(server.replace(/^http/, "ws"), "/api/browser/ws", query),
    imageUrl: (url: string) =>
      /^(data:|https?:)/.test(url) ? url : `${server}${url}`,
    uploadUrl: (name: string) =>
      buildUrl(server, "/api/upload", { context, name }),
  }
}

export type AgentApi = ReturnType<typeof agentApi>
