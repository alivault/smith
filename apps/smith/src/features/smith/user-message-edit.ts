import type {
  AgentState,
  ConversationItem,
  StateSyncPayload,
} from "@/lib/smith"
import { reconcileHistoryHead } from "@/features/smith/conversation-history-window"

// An edit of a user message shows at once. The click puts the message's text
// in the composer and cuts the shown conversation before the message, from
// the items that the page has. The server then moves the agent to a fork
// before the message (a replacement agent, `POST /api/agent/tree` with
// `clientEditor`). The replacement's first state names the agent that it
// replaces (`replaces`); the page keeps its view and its composer for it, so
// the long conversation does not render again and the text that the user
// typed meanwhile stays.

/** The loaded conversation: the tail, the head, and the counts. */
export type ConversationView = Pick<
  AgentState,
  "items" | "headItems" | "historyOffset" | "historyTotalCount"
>

export type UserMessageCut = ConversationView & {
  /** The message's text, for the composer. */
  text: string
  /** True when the message has images; the server's answer carries them. */
  hasImages: boolean
}

function isEditedMessage(item: ConversationItem, entryId: string) {
  return item.kind === "user" && item.forkEntryId === entryId
}

/**
 * The view after an edit of the user message `entryId`: the conversation
 * ends before the message. Undefined when the page does not have it.
 */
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
  // The message is in the head (after a jump to the first message): the
  // head before it is all of the conversation now.
  return {
    items: view.headItems.slice(0, headIndex),
    headItems: [],
    historyOffset: 0,
    historyTotalCount: headIndex,
    text: message.text,
    hasImages: message.images.length > 0,
  }
}

/** The view part of `state`. */
export function conversationView(state: ConversationView): ConversationView {
  return {
    items: state.items,
    headItems: state.headItems,
    historyOffset: state.historyOffset,
    historyTotalCount: state.historyTotalCount,
  }
}

/** What the page does with a state sync while an edit runs. */
export type EditSyncDecision =
  | { continues: false }
  | {
      continues: true
      /** Keep the page's cut view instead of the sync's items. */
      keepView: boolean
      /** The sync's composer images to show (from an older server). */
      fillImages: boolean
    }

/**
 * The edits of one page that the server did not finish yet. One owner of
 * the composer and of the cut view: the click. A state of the replacement
 * agent does not change them.
 */
export class PendingUserMessageEdits {
  /** The agent that the view shows; its replacement continues the view. */
  #agentId: string | undefined
  /** The replacement that the last answer named, when the server names it. */
  #expected: string | undefined
  /** Requests sent or queued and not answered. */
  #unsettled = 0
  /** Edits whose replacement did not send its state yet, oldest first. */
  #awaitingStates = 0
  #view: ConversationView | undefined
  #awaitingImages = false
  #generation = 0

  get active() {
    return this.#agentId !== undefined
  }

  /** A click: the view is cut. Returns the generation of the edit. */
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

  /** Whether the edit of `generation` is the latest one and still runs. */
  isLatest(generation: number) {
    return this.#generation === generation
  }

  /**
   * The server answered one request. `replacement` is the new agent when the
   * server names it. Returns whether the answer's images go in the
   * composer. Without images in the answer (an older server), the
   * replacement's state brings them.
   */
  settle(replacement: string | undefined, hasImages = false) {
    this.#unsettled = Math.max(0, this.#unsettled - 1)
    const fillImages = this.#awaitingImages && hasImages
    if (fillImages) this.#awaitingImages = false
    if (this.#unsettled === 0 && replacement) {
      // The replacement's state came first: the edit is done.
      if (this.#agentId === replacement) this.clear()
      else this.#expected = replacement
    }
    return fillImages
  }

  /** A request failed, or the page shows another agent: forget the edits. */
  clear() {
    this.#agentId = undefined
    this.#expected = undefined
    this.#unsettled = 0
    this.#awaitingStates = 0
    this.#view = undefined
    this.#awaitingImages = false
    this.#generation += 1
  }

  /**
   * Decide for a state sync. `previousAgentId` is the agent that the page
   * shows; `routeAgentId` is the agent that the user selected, if the route
   * waits for one.
   */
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
    // A state of the shown agent, for example from before the move.
    if (payload.agentId === agentId) return { continues: false }
    const replacesShown =
      previousAgentId === agentId &&
      (payload.replaces === agentId ||
        // An older server does not name the agent that a state replaces.
        (payload.replaces === undefined && routeAgentId !== payload.agentId))
    if (!replacesShown) {
      this.clear()
      return { continues: false }
    }
    const view = this.#view
    // The state is the replacement of the oldest edit that waits for one.
    const laterEdits = this.#awaitingStates > 1
    this.#awaitingStates = Math.max(0, this.#awaitingStates - 1)
    const keepView =
      view !== undefined &&
      (payload.historyTotalCount === view.historyTotalCount ||
        // A later edit cut more: the page's view is shorter.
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
