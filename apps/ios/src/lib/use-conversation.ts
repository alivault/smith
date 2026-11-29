/**
 * One agent's conversation, live. The event stream of the chat context,
 * pinned to the agent (`/events?agent=`), starts with a `state_sync` with
 * all items. Then `conversation_delta` events stream the answer, and each
 * `state_sync` brings a patch (`itemsPatch`) against the items the app has.
 * When a patch does not fit, the hook connects again for all items.
 *
 * The server sends the newest 100 items (`historyOffset` is where they
 * start); `loadEarlier` fetches older ones from `/api/agent/history`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AppState } from "react-native"

import { agentApi } from "./agent-api"
import { buildUrl } from "./api"
import { applyDelta, applyPatch } from "./items"
import {
  emitAgentExtensions,
  emitGitChanged,
  emitOpenFile,
  type OpenFileEvent,
} from "./events"
import { agentContext, useServer } from "./server"
import { openEventStream, type EventStream } from "./sse"
import type {
  ContextUsage,
  ConversationDelta,
  ConversationItem,
  ModelOption,
  PendingUserMessage,
  SkillOption,
  StateSync,
  UiRequest,
} from "./types"

export type ConversationState = {
  items: ConversationItem[]
  streaming: boolean
  compacting: boolean
  title?: string
  firstMessage?: string
  cwd?: string
  project?: string
  parentAgent?: { id: string; title: string }
  worktreeBranch?: string
  model?: ModelOption
  thinkingLevel?: string
  availableThinkingLevels: string[]
  availableModels: ModelOption[]
  availableSkills: SkillOption[]
  hideThinkingBlock: boolean
  contextUsage?: ContextUsage
  archived: boolean
  pending: PendingUserMessage[]
  historyOffset: number
  historyTotalCount: number
  workingMessage?: string
  /** Text that the server puts into the composer (after a tree jump). */
  editorText?: string
}

const EMPTY: ConversationState = {
  items: [],
  streaming: false,
  compacting: false,
  availableThinkingLevels: [],
  availableModels: [],
  availableSkills: [],
  hideThinkingBlock: false,
  archived: false,
  pending: [],
  historyOffset: 0,
  historyTotalCount: 0,
}

export function useConversation(
  agentPath: string,
  onUiRequest?: (request: UiRequest | { type: "dismiss"; id: string }) => void
) {
  const { server, installId } = useServer()
  const context = agentContext(installId, agentPath)
  const [state, setState] = useState<ConversationState>(EMPTY)
  const [older, setOlder] = useState<ConversationItem[]>([])
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [connected, setConnected] = useState(false)
  const itemsRef = useRef<ConversationItem[]>([])
  const offsetRef = useRef(0)
  const streamRef = useRef<EventStream | undefined>(undefined)
  const uiRef = useRef(onUiRequest)
  uiRef.current = onUiRequest
  const agentId = agentPath.replace(/^smith:/, "")
  const api = useMemo(
    () => agentApi(server, context, agentPath),
    [server, context, agentPath]
  )

  useEffect(() => {
    if (!server || !installId) return
    itemsRef.current = []
    offsetRef.current = 0
    // A tree jump replaces the agent with a new one; the stream follows it.
    let currentId = agentId
    setState(EMPTY)
    setOlder([])
    setLoaded(false)

    const setItems = (items: ConversationItem[]) => {
      itemsRef.current = items
      setState((previous) => ({ ...previous, items }))
    }

    const onSync = (sync: StateSync) => {
      if (sync.draft) return
      if (Array.isArray(sync.items)) {
        if (sync.agentId) currentId = sync.agentId
        itemsRef.current = sync.items
        // The window moved: the older items no longer join up.
        if (
          typeof sync.historyOffset === "number" &&
          sync.historyOffset !== offsetRef.current
        ) {
          offsetRef.current = sync.historyOffset
          setOlder([])
        }
        setLoaded(true)
      } else if (sync.agentId && sync.agentId !== currentId) {
        return
      } else if (sync.itemsPatch) {
        if (sync.itemsPatch.previousLength !== itemsRef.current.length) {
          stream.restart()
          return
        }
        itemsRef.current = applyPatch(itemsRef.current, sync.itemsPatch)
      }
      setState((previous) => ({
        items: itemsRef.current,
        streaming: sync.streaming ?? previous.streaming,
        compacting: sync.compacting ?? previous.compacting,
        title: sync.agentName ?? previous.title,
        firstMessage: sync.firstMessage ?? previous.firstMessage,
        cwd: sync.cwd ?? previous.cwd,
        project: sync.project ?? previous.project,
        parentAgent: Array.isArray(sync.items)
          ? sync.parentAgent
          : previous.parentAgent,
        worktreeBranch: Array.isArray(sync.items)
          ? sync.worktree?.branch
          : previous.worktreeBranch,
        model: sync.model ?? previous.model,
        thinkingLevel: sync.thinkingLevel ?? previous.thinkingLevel,
        availableThinkingLevels:
          sync.availableThinkingLevels ?? previous.availableThinkingLevels,
        availableModels: sync.availableModels ?? previous.availableModels,
        availableSkills: sync.availableSkills ?? previous.availableSkills,
        hideThinkingBlock: sync.hideThinkingBlock ?? previous.hideThinkingBlock,
        contextUsage: sync.contextUsage ?? previous.contextUsage,
        archived:
          sync.archived ??
          (Array.isArray(sync.items) ? false : previous.archived),
        pending: sync.pendingUserMessages ?? previous.pending,
        historyOffset: sync.historyOffset ?? previous.historyOffset,
        historyTotalCount: sync.historyTotalCount ?? previous.historyTotalCount,
        workingMessage: sync.uiState
          ? sync.uiState.workingMessage
          : previous.workingMessage,
        editorText: sync.uiState?.editorText ?? previous.editorText,
      }))
    }

    const stream = openEventStream({
      url: () => buildUrl(server, "/events", { context, agent: agentPath }),
      resume: false,
      onStatus: (status) => setConnected(status === "open"),
      onEvent: (data) => {
        const event = data as { type?: string; id?: string }
        if (event.type === "state_sync") onSync(event as StateSync)
        else if (event.type === "conversation_delta") {
          const delta = event as ConversationDelta
          if (delta.agentId && delta.agentId !== currentId) return
          const next = applyDelta(itemsRef.current, delta.operations)
          if (next) setItems(next)
        } else if (event.type === "extension_ui_request") {
          uiRef.current?.(event as UiRequest)
        } else if (event.type === "extension_ui_dismiss" && event.id) {
          uiRef.current?.({ type: "dismiss", id: event.id })
        } else if (event.type === "agent_extensions") {
          const change = event as { agentId?: string; kind?: string }
          if (change.agentId) emitAgentExtensions(change.agentId, change.kind)
        } else if (event.type === "git_changed") {
          const change = event as { cwd?: string; repositoryRoot?: string }
          if (change.cwd) emitGitChanged(change.cwd, change.repositoryRoot)
        } else if (event.type === "open_file") {
          const open = event as OpenFileEvent
          if (open.path && (!open.agentId || open.agentId === currentId))
            emitOpenFile(open)
        }
      },
    })
    streamRef.current = stream
    const subscription = AppState.addEventListener("change", (appState) => {
      if (appState === "active") stream.restart()
    })
    return () => {
      subscription.remove()
      stream.close()
      streamRef.current = undefined
    }
  }, [server, installId, context, agentPath, agentId])

  const loadEarlier = useCallback(async () => {
    const before = offsetRef.current - older.length
    if (before <= 0 || loadingOlder) return
    setLoadingOlder(true)
    try {
      const page = await api.history(before, 50)
      setOlder((current) => [...page.items, ...current])
    } finally {
      setLoadingOlder(false)
    }
  }, [api, older.length, loadingOlder])

  const clearEditorText = useCallback(
    () => setState((previous) => ({ ...previous, editorText: undefined })),
    []
  )

  const items = useMemo(
    () => (older.length ? [...older, ...state.items] : state.items),
    [older, state.items]
  )
  const earlierCount = Math.max(0, state.historyOffset - older.length)

  return {
    state,
    items,
    earlierCount,
    loadEarlier,
    loadingOlder,
    loaded,
    connected,
    api,
    clearEditorText,
    reconnect: () => streamRef.current?.restart(),
  }
}
