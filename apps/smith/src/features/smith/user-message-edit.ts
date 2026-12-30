import type {
  AgentState,
  ConversationItem,
  StateSyncPayload,
} from "@/lib/smith"
import { reconcileHistoryHead } from "@/features/smith/conversation-history-window"

export type ConversationView = Pick<
  AgentState,
  "items" | "headItems" | "historyOffset" | "historyTotalCount"
>

export type UserMessageCut = ConversationView & {
  text: string
  hasImages: boolean
}

function isEditedMessage(item: ConversationItem, entryId: string) {
  return item.kind === "user" && item.forkEntryId === entryId
}

export function cutAtUserMessage(
  view: ConversationView,
  entryId: string
): UserMessageCut | undefined {
  const tailIndex = view.items.findIndex((item) =>
    isEditedMessage(item, entryId)
  )
  if (tailIndex >= 0) {
    const message = view.items[tailIndex]
    if (message?.kind !== "user") return undefined
    const historyTotalCount = view.historyOffset + tailIndex
    return {
      items: view.items.slice(0, tailIndex),
      headItems: reconcileHistoryHead(
        view.headItems,
        view.historyOffset,
        historyTotalCount
      ),
      historyOffset: view.historyOffset,
      historyTotalCount,
      text: message.text,
      hasImages: message.images.length > 0,
    }
  }
  const headIndex = view.headItems.findIndex((item) =>
    isEditedMessage(item, entryId)
  )
  const message = view.headItems[headIndex]
  if (headIndex < 0 || message?.kind !== "user") return undefined
  return {
    items: view.headItems.slice(0, headIndex),
    headItems: [],
    historyOffset: 0,
    historyTotalCount: headIndex,
    text: message.text,
    hasImages: message.images.length > 0,
  }
}

export function conversationView(state: ConversationView): ConversationView {
  return {
    items: state.items,
    headItems: state.headItems,
    historyOffset: state.historyOffset,
    historyTotalCount: state.historyTotalCount,
  }
}

export type EditSyncDecision =
  | { continues: false }
  | {
      continues: true
      keepView: boolean
      fillImages: boolean
    }

export class PendingUserMessageEdits {
  #agentId: string | undefined
  #expected: string | undefined
  #unsettled = 0
  #awaitingStates = 0
  #view: ConversationView | undefined
  #awaitingImages = false
  #generation = 0

  get active() {
    return this.#agentId !== undefined
  }

  start(agentId: string, view: ConversationView, hasImages: boolean) {
    this.#agentId ??= agentId
    this.#expected = undefined
    this.#unsettled += 1
    this.#awaitingStates += 1
    this.#view = view
    this.#awaitingImages = hasImages
    this.#generation += 1
    return this.#generation
  }

  isLatest(generation: number) {
    return this.#generation === generation
  }

  settle(replacement: string | undefined, hasImages = false) {
    this.#unsettled = Math.max(0, this.#unsettled - 1)
    const fillImages = this.#awaitingImages && hasImages
    if (fillImages) this.#awaitingImages = false
    if (this.#unsettled === 0 && replacement) {
      if (this.#agentId === replacement) this.clear()
      else this.#expected = replacement
    }
    return fillImages
  }

  clear() {
    this.#agentId = undefined
    this.#expected = undefined
    this.#unsettled = 0
    this.#awaitingStates = 0
    this.#view = undefined
    this.#awaitingImages = false
    this.#generation += 1
  }

  onStateSync(
    payload: Pick<
      StateSyncPayload,
      "agentId" | "replaces" | "historyTotalCount" | "uiState"
    >,
    previousAgentId: string | undefined,
    routeAgentId?: string
  ): EditSyncDecision {
    const agentId = this.#agentId
    if (agentId === undefined || !payload.agentId) return { continues: false }
    if (payload.agentId === agentId) return { continues: false }
    const replacesShown =
      previousAgentId === agentId &&
      (payload.replaces === agentId ||
        (payload.replaces === undefined && routeAgentId !== payload.agentId))
    if (!replacesShown) {
      this.clear()
      return { continues: false }
    }
    const view = this.#view
    const laterEdits = this.#awaitingStates > 1
    this.#awaitingStates = Math.max(0, this.#awaitingStates - 1)
    const keepView =
      view !== undefined &&
      (payload.historyTotalCount === view.historyTotalCount ||
        (laterEdits &&
          typeof payload.historyTotalCount === "number" &&
          view.historyTotalCount < payload.historyTotalCount))
    const fillImages =
      this.#awaitingImages && (payload.uiState?.editorImages?.length ?? 0) > 0
    if (fillImages) this.#awaitingImages = false
    this.#agentId = payload.agentId
    if (
      this.#unsettled === 0 &&
      (this.#expected === undefined || this.#expected === payload.agentId)
    ) {
      this.clear()
    }
    return { continues: true, keepView, fillImages }
  }
}
