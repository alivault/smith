/**
 * One agent's conversation, live. The event stream of the chat context,
 * pinned to the agent (`/events?agent=`), starts with a `state_sync` with
 * all items. Then `conversation_delta` events stream the answer, and each
 * `state_sync` brings a patch (`itemsPatch`) against the items the app has.
 * When a patch does not fit, the hook connects again for all items.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { AppState } from "react-native"

import { apiPost, buildUrl } from "./api"
import { applyDelta, applyPatch } from "./items"
import { contextIds, useServer } from "./server"
import { openEventStream, type EventStream } from "./sse"
import type {
  ConversationDelta,
  ConversationItem,
  ModelOption,
  PendingUserMessage,
  StateSync,
} from "./types"

export type ConversationState = {
  items: ConversationItem[]
  streaming: boolean
  compacting: boolean
  title?: string
  cwd?: string
  model?: ModelOption
  thinkingLevel?: string
  archived: boolean
  pending: PendingUserMessage[]
  historyOffset: number
  workingMessage?: string
}

const EMPTY: ConversationState = {
  items: [],
  streaming: false,
  compacting: false,
  archived: false,
  pending: [],
  historyOffset: 0,
}

function randomId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function useConversation(agentPath: string) {
  const { server, installId } = useServer()
  const context = contextIds(installId).chat
  const [state, setState] = useState<ConversationState>(EMPTY)
  const [loaded, setLoaded] = useState(false)
  const [connected, setConnected] = useState(false)
  const itemsRef = useRef<ConversationItem[]>([])
  const streamRef = useRef<EventStream | undefined>(undefined)
  const agentId = agentPath.replace(/^smith:/, "")

  useEffect(() => {
    if (!server || !installId) return
    itemsRef.current = []
    setState(EMPTY)
    setLoaded(false)

    const setItems = (items: ConversationItem[]) => {
      itemsRef.current = items
      setState((previous) => ({ ...previous, items }))
    }

    const onSync = (sync: StateSync) => {
      if (sync.agentId && sync.agentId !== agentId) return
      if (sync.draft) return
      if (Array.isArray(sync.items)) {
        itemsRef.current = sync.items
        setLoaded(true)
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
        title: sync.agentName ?? sync.uiState?.title ?? previous.title,
        cwd: sync.cwd ?? previous.cwd,
        model: sync.model ?? previous.model,
        thinkingLevel: sync.thinkingLevel ?? previous.thinkingLevel,
        archived:
          sync.archived ??
          (Array.isArray(sync.items) ? false : previous.archived),
        pending: sync.pendingUserMessages ?? previous.pending,
        historyOffset: sync.historyOffset ?? previous.historyOffset,
        workingMessage: sync.uiState
          ? sync.uiState.workingMessage
          : previous.workingMessage,
      }))
    }

    const stream = openEventStream({
      url: () => buildUrl(server, "/events", { context, agent: agentPath }),
      resume: false,
      onStatus: (status) => setConnected(status === "open"),
      onEvent: (data) => {
        const event = data as { type?: string }
        if (event.type === "state_sync") onSync(event as StateSync)
        else if (event.type === "conversation_delta") {
          const delta = event as ConversationDelta
          if (delta.agentId && delta.agentId !== agentId) return
          const next = applyDelta(itemsRef.current, delta.operations)
          if (next) setItems(next)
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

  const send = useCallback(
    async (message: string) => {
      const result = await apiPost<{ queued?: boolean }>(
        server,
        "/api/prompt",
        {
          message,
          clientRequestId: randomId(),
          // While the agent works, a new message waits for the turn to end.
          ...(state.streaming ? { streamingBehavior: "followUp" } : {}),
        },
        { context, agent: agentPath }
      )
      return result
    },
    [server, context, agentPath, state.streaming]
  )

  const abort = useCallback(async () => {
    await apiPost(server, "/api/abort", {}, { context, agent: agentPath })
  }, [server, context, agentPath])

  return { state, loaded, connected, send, abort }
}
