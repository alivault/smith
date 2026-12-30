import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import { flushSync } from "react-dom"
import {
  ArrowDownIcon,
  ArrowDownToLineIcon,
  ArrowUpIcon,
  ArrowUpToLineIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { Kbd } from "@/components/ui/kbd"
import { Spinner } from "@/components/ui/spinner"
import { TitleTooltip } from "@/components/ui/tooltip"
import { shallowRecordEqual } from "@/features/smith/app-shell-common"
import type {
  AppShellComposerActions,
  AppShellComposerSnapshot,
} from "@/features/smith/app-shell-composer-state"
import type { ComposerPanelHandle } from "@/features/smith/composer-panel"
import {
  ConversationQueue,
  type ConversationQueueHandle,
} from "@/features/smith/conversation-queue"
import type { AppShellDisplaySettingsState } from "@/features/smith/app-shell-types"
import {
  COMPACT_WORKING_LABEL,
  WORKING_LABEL,
  type AppShellWorkingState,
} from "@/features/smith/app-shell-working-state"
import { NewAgentGreeting } from "@/features/smith/new-agent-greeting"
import {
  conversationNavShortcut,
  formatShortcutLabel,
} from "@/features/smith/keyboard-shortcuts"
import { Elapsed } from "@/components/ai-elements/elapsed"
import {
  AssistantMessagesStoreCard,
  UserMessageCard,
} from "@/features/smith/conversation-view"
import {
  assistantMessagesSnapshotFromStore,
  createConversationItemsStore,
  createMutableAssistantMessagesStore,
  useConversationGroupDescriptors,
  useConversationHasAssistantOutput,
  useConversationHasMessages,
  useConversationItem,
  usePendingCompactionRow,
  type ConversationItemsStore,
  type MutableAssistantMessagesStore,
  type RenderConversationGroupDescriptor,
} from "@/features/smith/app-shell-conversation-store"
import { isLocalOnlyConversationItem } from "@/features/smith/app-shell-utils"
import {
  newTurnHoldsTop,
  useAppShellMessageScroll,
  useMessageJumpValue,
  type MessageJumpStateStore,
} from "@/features/smith/use-app-shell-message-scroll"
import { smithAgentScopeKey, smithQueryKeys } from "@/features/smith/query-keys"
import { useMachineFeature } from "@/features/smith/machine-store"
import { useMachineId } from "@/lib/smith/machine-context"
import { openConversationDevLink } from "./conversation-dev-link"
import { openConversationGitHubLink } from "./conversation-github-link"
import { openGitHubItem } from "./right-sidebar-prs-data"
import { LiveStepsScope, useHasLiveSteps } from "./live-steps"
import { useToolRenderContext } from "./tool-renderers/registry"
import type { GhRepo } from "@/lib/smith/api"
import { normalizeCwd } from "./right-sidebar-shared"
import {
  hasItemsToUnload,
  historyGapCount,
  unloadStarts,
  type HistoryLoadKind,
} from "@/features/smith/conversation-history-window"
import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScrollerScrollable,
} from "@/components/ui/message-scroller"
import {
  useSelector,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import type { AgentState, ConversationItem } from "@/lib/smith"
import type { SearchHit } from "./conversation-search"
import type { HistoryPage } from "./conversation-history-window"
import {
  ConversationLastRowContext,
  useNewTurn,
} from "@/features/smith/sent-message-room"
import { toast } from "@/lib/smith/toast"
import { parseAgentNotice } from "@/lib/smith/agent-notice"
import {
  ConversationImageGalleryProvider,
  ConversationImageGalleryView,
  createConversationImageGalleryStore,
  type ConversationImageGalleryStore,
} from "@/features/smith/conversation-image-gallery"
import { FLOATING_BUTTON_CLASS } from "@/features/smith/agent/shared"
import { collectConversationImages } from "@/features/smith/conversation-images"

/**
 * The column of the messages. The composer is 80ch wide, and its top edge is
 * straight (to about 0.1px) from 20px inside its sides. The messages keep
 * these 20px, so they scroll behind the straight part. In a small window, the
 * paddings do the same (`VIEWPORT_PADDING_CLASS` here, `px-4` at the composer).
 */
const CONVERSATION_COLUMN_CLASS = "mx-auto w-full max-w-[calc(80ch-2.5rem)]"

/**
 * The space beside the messages. On the desktop, the right side is never
 * smaller than the jump buttons need (their inset, their width, and a gap of
 * 1rem), so they never cover a message. On the phone, the text needs the
 * width more: the buttons can cover it. `--column-side` is the space of a centered column:
 * where it is larger, the messages stay in the middle, as the composer.
 */
const VIEWPORT_PADDING_CLASS =
  "px-[max(2.25rem,var(--column-side))] md:pr-[max(66px,var(--column-side))]"

type SearchJump = {
  agentId: string
  hit: SearchHit
  query: string
  item: ConversationItem
  page?: HistoryPage
  load: (after: number, limit: number) => Promise<HistoryPage>
}

export type AppShellConversationFrameHandle = {
  showSearchHit: (result: SearchJump) => void
  jumpToNextMessage: () => void
  jumpToPreviousMessage: () => void
  scrollConversationToBottom: () => void
  /**
   * Show `items`, the shown items up to the row of `from` (an element in
   * it), at once. Many rows go out in steps, after they hide.
   */
  cutConversation: (items: Array<ConversationItem>, from?: Element) => void
}

/**
 * A cut of more items than this hides the rows at once, and removes them
 * after the frame that shows the cut, while the rows are out of the page.
 * React takes about 0.1 ms to remove a row. WebKit also restyles the page
 * for each row that leaves it (about 5 ms a row in a long conversation,
 * because of the `:has()` rules), so a cut of 1,000 rows in place took
 * seconds. Rows that leave a detached element cost nothing there.
 */
const CUT_HIDE_ITEMS = 60

function ConversationLatestMessageButton({
  conversationItemsStore,
  draft,
  onClick,
  streaming,
}: {
  conversationItemsStore: ConversationItemsStore
  draft: boolean
  onClick: () => void
  streaming: boolean
}) {
  const hasMessages = useConversationHasMessages(conversationItemsStore)
  const scrollable = useMessageScrollerScrollable()
  const isDisabled = draft || !hasMessages || !scrollable.end
  // The turn can stream below the view. A ring on the button shows that
  // there is live output out of view.
  const showStreaming = streaming && !isDisabled
  const label = showStreaming
    ? "Jump to latest message, response is streaming"
    : "Jump to latest message"

  return (
    <TitleTooltip
      title="Jump to latest message"
      kbd={formatShortcutLabel(conversationNavShortcut("ArrowDown"))}
    >
      <Button
        variant="outline"
        size="icon"
        disabled={isDisabled}
        className={cn(
          FLOATING_BUTTON_CLASS,
          "pointer-events-auto relative rounded-full disabled:pointer-events-none disabled:opacity-0"
        )}
        aria-label={label}
        onClick={onClick}
      >
        <ArrowDownIcon className="size-4" />
        {showStreaming ? (
          <Spinner
            role="presentation"
            aria-hidden="true"
            aria-label={undefined}
            strokeWidth={1.5}
            className="absolute -inset-px size-[calc(100%+2px)]"
          />
        ) : null}
      </Button>
    </TitleTooltip>
  )
}

/** A ring around a jump button while its messages load. */
function JumpButtonSpinner() {
  return (
    <Spinner
      role="presentation"
      aria-hidden="true"
      aria-label={undefined}
      strokeWidth={1.5}
      className="absolute -inset-px size-[calc(100%+2px)]"
    />
  )
}

function ConversationFirstMessageButton({
  canLoadFirst,
  conversationItemsStore,
  draft,
  loading,
  onClick,
  onIntent,
}: {
  /** The first message is not loaded, and a click loads it. */
  canLoadFirst: boolean
  conversationItemsStore: ConversationItemsStore
  draft: boolean
  loading: boolean
  onClick: () => void
  /** The pointer or the focus came to the button: a click can come soon. */
  onIntent: () => void
}) {
  const hasMessages = useConversationHasMessages(conversationItemsStore)
  const scrollable = useMessageScrollerScrollable()
  const isDisabled =
    draft || !hasMessages || (!scrollable.start && !canLoadFirst)

  return (
    <TitleTooltip title="Jump to first message">
      <Button
        variant="outline"
        size="icon"
        disabled={isDisabled}
        className={cn(
          FLOATING_BUTTON_CLASS,
          "pointer-events-auto relative rounded-full disabled:pointer-events-none disabled:opacity-0"
        )}
        aria-label={
          loading ? "Jump to first message, loading" : "Jump to first message"
        }
        aria-busy={loading || undefined}
        onClick={onClick}
        onPointerEnter={canLoadFirst ? onIntent : undefined}
        onPointerDown={canLoadFirst ? onIntent : undefined}
        onFocus={canLoadFirst ? onIntent : undefined}
      >
        <ArrowUpIcon className="size-4" />
        {loading ? <JumpButtonSpinner /> : null}
      </Button>
    </TitleTooltip>
  )
}

function ConversationMessageJumpButton({
  canLoad = false,
  direction,
  jumpStateStore,
  loading = false,
  onClick,
}: {
  /** Messages in this direction are not loaded, and a click loads them. */
  canLoad?: boolean
  direction: "next" | "previous"
  jumpStateStore: MessageJumpStateStore
  loading?: boolean
  onClick: () => void
}) {
  const isDisabled = useMessageJumpValue(jumpStateStore, (snapshot) =>
    direction === "next"
      ? !snapshot.hasNextMessageJumpTarget
      : !snapshot.hasPreviousMessageJumpTarget
  )
  const label =
    direction === "next"
      ? "Jump to your next message"
      : "Jump to your previous message"
  const Icon = direction === "next" ? ArrowDownToLineIcon : ArrowUpToLineIcon

  return (
    <TitleTooltip
      title={label}
      kbd={formatShortcutLabel(
        conversationNavShortcut(
          direction === "next" ? "ArrowRight" : "ArrowLeft"
        )
      )}
    >
      <Button
        variant="outline"
        size="icon"
        disabled={isDisabled && !canLoad}
        className={cn(
          FLOATING_BUTTON_CLASS,
          "pointer-events-auto relative rounded-full disabled:pointer-events-none disabled:opacity-0"
        )}
        aria-label={loading ? `${label}, loading` : label}
        aria-busy={loading || undefined}
        onClick={onClick}
      >
        <Icon className="size-4" />
        {loading ? <JumpButtonSpinner /> : null}
      </Button>
    </TitleTooltip>
  )
}

// The buttons sit in a column at the bottom right: first, previous, next,
// latest. A hidden button keeps its space, so the buttons do not move.
// With centered messages, the column is 6rem wider than the text column
// (two buttons of 2.25rem and two gaps of 0.75rem). When the pane is wide
// enough, the buttons sit next to the text, not on it.
function ConversationJumpButtons({
  canLoadFirst,
  centerMessages,
  conversationItemsStore,
  draft,
  firstLoading,
  jumpStateStore,
  onFirst,
  onFirstIntent,
  onLatest,
  onNext,
  onPrevious,
  olderAtStart,
  previousLoading,
  streaming,
}: {
  canLoadFirst: boolean
  centerMessages: boolean
  conversationItemsStore: ConversationItemsStore
  draft: boolean
  firstLoading: boolean
  jumpStateStore: MessageJumpStateStore
  onFirst: () => void
  onFirstIntent: () => void
  onLatest: () => void
  onNext: () => void
  onPrevious: () => void
  /** Messages before the first row are not loaded. */
  olderAtStart: boolean
  previousLoading: boolean
  streaming: boolean
}) {
  return (
    <div className="pointer-events-none absolute inset-x-4 bottom-4 z-10 md:inset-x-[18px] md:bottom-[18px]">
      <div
        className={cn(
          "flex flex-col items-end gap-2",
          centerMessages && "mx-auto w-full max-w-[calc(80ch+6rem)]"
        )}
      >
        <ConversationFirstMessageButton
          canLoadFirst={canLoadFirst}
          conversationItemsStore={conversationItemsStore}
          draft={draft}
          loading={firstLoading}
          onClick={onFirst}
          onIntent={onFirstIntent}
        />
        <ConversationMessageJumpButton
          canLoad={olderAtStart}
          direction="previous"
          jumpStateStore={jumpStateStore}
          loading={previousLoading}
          onClick={onPrevious}
        />
        <ConversationMessageJumpButton
          direction="next"
          jumpStateStore={jumpStateStore}
          onClick={onNext}
        />
        <ConversationLatestMessageButton
          conversationItemsStore={conversationItemsStore}
          draft={draft}
          onClick={onLatest}
          streaming={streaming}
        />
      </div>
    </div>
  )
}

type AppShellConversationAgentState = Pick<
  AgentState,
  | "cwd"
  | "draft"
  | "historyOffset"
  | "historyTotalCount"
  | "agentFile"
  | "agentId"
  | "scrollScope"
  | "streaming"
> & {
  /** The number of items in the head; see `conversation-history-window.ts`. */
  headCount: number
}

function useAppShellConversationAgentState(store: SmithStore<AgentState>) {
  return useSelector(
    store,
    (agentState) => ({
      cwd: agentState.cwd,
      draft: agentState.draft,
      historyOffset: agentState.historyOffset,
      historyTotalCount: agentState.historyTotalCount,
      agentFile: agentState.agentFile,
      agentId: agentState.agentId,
      scrollScope: agentState.scrollScope,
      streaming: agentState.streaming,
      headCount: agentState.headItems.length,
    }),
    { compare: shallowRecordEqual }
  )
}

const HISTORY_AUTOLOAD_THRESHOLD_PX = 48

// This row sits above the scroller content, not inside it. The first message
// row then stays the first item, so the scroller keeps the reader in place
// when older messages are prepended.
function ConversationEarlierMessages({
  isLoading,
  onLoad,
  viewport,
}: {
  isLoading: boolean
  onLoad: () => Promise<void>
  viewport: HTMLDivElement | null
}) {
  const scrollable = useMessageScrollerScrollable()
  const load = () => {
    if (isLoading) return
    void onLoad()
  }

  React.useEffect(() => {
    if (!viewport || isLoading || scrollable.start) return
    // A hidden conversation (another tab on the phone, another machine) has
    // no size and looks scrolled to the top. Each page would ask for the
    // next one, until the whole history is on the page.
    if (viewport.clientHeight === 0) return
    if (viewport.scrollTop > HISTORY_AUTOLOAD_THRESHOLD_PX) return
    load()
  }, [isLoading, load, scrollable.start, viewport])

  return (
    <div className="flex justify-center py-3">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={isLoading}
        onClick={load}
      >
        {isLoading ? <Spinner /> : null}
        {isLoading ? "Loading earlier messages…" : "Load earlier messages"}
      </Button>
    </div>
  )
}

/** How long the reader is at the end before old messages go. */
const UNLOAD_DELAY_MS = 2000
/**
 * Old messages go in steps of this many user messages, with a pause between
 * the steps: Safari needs about 2 ms for each row that leaves the page.
 */
const UNLOAD_STEP_MESSAGES = 5
const UNLOAD_STEP_PAUSE_MS = 100

/**
 * Unload old messages when the reader is back at the end of the
 * conversation, so that a long conversation stays as fast as a new one. It
 * tries again while the reader does something that needs them.
 */
function ConversationHistoryUnloader({
  agentState,
  conversationItemsStore,
  loading,
  onUnload,
  viewport,
}: {
  agentState: AppShellConversationAgentState
  conversationItemsStore: ConversationItemsStore
  loading: boolean
  onUnload: (start: ConversationItem) => void
  viewport: HTMLDivElement | null
}) {
  const scrollable = useMessageScrollerScrollable()
  const waiting =
    !loading &&
    !agentState.draft &&
    !scrollable.end &&
    hasItemsToUnload(agentState)

  /** Unload one step. The result tells whether messages went. */
  const unload = React.useEffectEvent((view: HTMLElement) => {
    // A hidden conversation has no positions to keep.
    if (view.clientHeight === 0) return false
    if (view.scrollHeight - view.clientHeight - view.scrollTop > 1) return false
    if (newTurnHoldsTop(view)) return false
    const selection = document.getSelection()
    if (
      selection &&
      !selection.isCollapsed &&
      view.contains(selection.anchorNode)
    ) {
      return false
    }
    // An open image can go to the images of older messages.
    if (document.querySelector("[data-lightbox-slide]")) return false

    // Enough stays above the view that its top is not near: near the top,
    // older messages load by themselves.
    const limit = view.getBoundingClientRect().top - view.clientHeight * 2
    const { items } = conversationItemsStore.getSnapshot()
    const starts = unloadStarts(items, isLocalOnlyConversationItem)
    const rowOf = (start: ConversationItem | undefined) => {
      const key = CSS.escape(start?.renderKey || start?.itemKey || "")
      return view.querySelector<HTMLElement>(
        `[data-slot="message-scroller-content"] [data-search-message="${key}"]`
      )
    }
    const content = view.querySelector<HTMLElement>(
      '[data-slot="message-scroller-content"]'
    )
    if (!content) return false
    const last = starts.findIndex((start) => {
      const row = rowOf(start)
      return row !== null && row.getBoundingClientRect().top <= limit
    })
    const hasHead = agentState.headCount > 0
    // Without a message to start with, only the head goes.
    const start =
      last >= 0
        ? starts[Math.max(last, starts.length - 1 - UNLOAD_STEP_MESSAGES)]
        : content.getBoundingClientRect().top <= limit
          ? items[0]
          : undefined
    if (!start || (start === items[0] && !hasHead)) return false
    // Keep the rows where the reader sees them.
    const bottom = content.getBoundingClientRect().bottom
    flushSync(() => onUnload(start))
    const moved = content.getBoundingClientRect().bottom - bottom
    if (Math.abs(moved) >= 1) view.scrollTop += moved
    return true
  })

  React.useEffect(() => {
    if (!waiting || !viewport) return
    let timer = 0
    const next = (delay: number) => {
      timer = window.setTimeout(() => {
        next(unload(viewport) ? UNLOAD_STEP_PAUSE_MS : UNLOAD_DELAY_MS)
      }, delay)
    }
    next(UNLOAD_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [waiting, viewport])

  return null
}

/** How far outside the view the gap row starts to load. */
const HISTORY_GAP_AUTOLOAD_MARGIN_PX = 300

/**
 * The row between the head and the tail of a long conversation. When it
 * comes into view, it loads a page on the side that the reader comes from:
 * below the middle of the view (the reader scrolls down through the head)
 * the next page of the head, which goes in below the view; above the middle
 * (the reader scrolls up from the tail) an older page of the tail, which
 * the scroller keeps the reader in place for. After each page it looks
 * again, so it loads until it leaves the view.
 */
function ConversationHistoryGap({
  centerMessages,
  count,
  historyLoad,
  onLoadHistory,
  viewport,
}: {
  centerMessages: boolean
  count: number
  historyLoad: HistoryLoadKind | null
  onLoadHistory: (kind: HistoryLoadKind) => Promise<boolean>
  viewport: HTMLDivElement | null
}) {
  const rowRef = React.useRef<HTMLDivElement | null>(null)
  const busy = historyLoad !== null
  const latestRef = React.useRef({ busy, onLoadHistory })
  React.useLayoutEffect(() => {
    latestRef.current = { busy, onLoadHistory }
  })
  const checkRef = React.useRef<() => void>(() => {})

  React.useEffect(() => {
    const row = rowRef.current
    if (!row || !viewport || typeof IntersectionObserver === "undefined") {
      return
    }
    // Measure, not the observer's last entry: after a page, the effect
    // below runs before the observer reports the row's new place.
    const check = () => {
      if (latestRef.current.busy) return
      const rowRect = row.getBoundingClientRect()
      const viewRect = viewport.getBoundingClientRect()
      const margin = HISTORY_GAP_AUTOLOAD_MARGIN_PX
      if (
        rowRect.bottom < viewRect.top - margin ||
        rowRect.top > viewRect.bottom + margin
      ) {
        return
      }
      const below =
        rowRect.top + rowRect.height / 2 >= viewRect.top + viewRect.height / 2
      void latestRef.current.onLoadHistory(below ? "forward" : "older")
    }
    checkRef.current = check
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) check()
      },
      {
        root: viewport,
        rootMargin: `${HISTORY_GAP_AUTOLOAD_MARGIN_PX}px 0px`,
      }
    )
    observer.observe(row)
    return () => {
      observer.disconnect()
      checkRef.current = () => {}
    }
  }, [viewport])

  // Look again after a page, in a frame: the head rows of the page render
  // after this effect.
  React.useEffect(() => {
    if (busy) return
    const frame = window.requestAnimationFrame(() => checkRef.current())
    return () => window.cancelAnimationFrame(frame)
  }, [busy])

  return (
    <div
      ref={rowRef}
      data-conversation-history-gap="true"
      className={cn(
        "flex items-center justify-center gap-1 pt-4 text-sm text-muted-foreground",
        centerMessages && CONVERSATION_COLUMN_CLASS
      )}
    >
      <span>
        {count.toLocaleString()} earlier {count === 1 ? "message" : "messages"}
      </span>
      <span aria-hidden="true">·</span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={busy}
        onClick={() => void onLoadHistory("forward")}
      >
        {busy ? <Spinner /> : null}
        {busy ? "Loading…" : "Load"}
      </Button>
    </div>
  )
}

type AppShellConversationFrameProps = {
  autoScrollEnabled: boolean
  centerMessages: boolean
  children: React.ReactNode
  conversationItemsStore: ConversationItemsStore
  emptyState: React.ReactNode
  /** The rows of the head, above the scroller content. */
  head: React.ReactNode
  hideThinking: boolean
  hideToolBlocks: boolean
  historyLoad: HistoryLoadKind | null
  isAgentViewLoading: boolean
  onLoadHistory: (kind: HistoryLoadKind) => Promise<boolean>
  onUnloadHistory: (start: ConversationItem) => void
  onPrefetchHistoryHead: () => void
  ref?: React.Ref<AppShellConversationFrameHandle>
  agentState: AppShellConversationAgentState
  viewportElementRef?: React.RefObject<HTMLElement | null>
}

/**
 * Keep the scroll position of the conversation while the app shell of this
 * machine is hidden (see `routes/index.tsx`). A hidden shell gets
 * `display: none`, which loses the position. When the shell shows again,
 * the message scroller sees its viewport grow from zero and scrolls to the
 * end in an animation frame from its resize observer. Its observer starts
 * in a passive effect of a child. This observer starts in a passive effect
 * of the parent, so its callback and its animation frame come later: this
 * restore wins. The observer stops after a short time.
 */
function usePreservedScrollWhileHidden(
  elementRef: React.RefObject<HTMLElement | null>
) {
  const savedRef = React.useRef<{ element: HTMLElement; top: number } | null>(
    null
  )
  React.useLayoutEffect(() => {
    // React attaches the viewport ref again only after this effect, so use
    // the element from the hide. It is the same element when it is still in
    // the document.
    const saved = savedRef.current
    if (saved?.element.isConnected) saved.element.scrollTop = saved.top
    return () => {
      const element = elementRef.current
      savedRef.current = element ? { element, top: element.scrollTop } : null
    }
  }, [elementRef])
  React.useEffect(() => {
    const saved = savedRef.current
    if (!saved?.element.isConnected) return
    let frame = 0
    const observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => {
        saved.element.scrollTop = saved.top
      })
    })
    observer.observe(saved.element)
    const stop = window.setTimeout(() => observer.disconnect(), 500)
    return () => {
      window.clearTimeout(stop)
      window.cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [])
}

function AppShellConversationFrame(props: AppShellConversationFrameProps) {
  const viewportElementRef = React.useRef<HTMLElement | null>(null)
  usePreservedScrollWhileHidden(viewportElementRef)
  // Remount the scroller for each agent so the opening position applies
  // again and no follow state leaks between agents.
  // The key also changes when the agent view finishes loading, because
  // the scroller treats rows that arrive later as new turns. The
  // replacement of an edit keeps the key (`scrollScope`): it is the same
  // conversation, and a remount renders all rows again.
  const agentScrollKey = `${
    props.agentState.scrollScope ||
    smithAgentScopeKey(props.agentState) ||
    "none"
  }:${props.isAgentViewLoading ? "loading" : "ready"}`

  return (
    <MessageScrollerProvider
      key={agentScrollKey}
      autoScroll={props.autoScrollEnabled}
      scrollPreviousItemPeek={0}
    >
      <AppShellConversationScroller
        {...props}
        viewportElementRef={viewportElementRef}
      />
    </MessageScrollerProvider>
  )
}

// Show only the neighborhood of a distant match in the unloaded interval.
// Preserve the live tail and trim overlaps with the first history page.
function SearchHistoryRows({
  result,
  centerMessages,
  start,
  end,
  hideThinking,
  hideToolBlocks,
}: {
  result: SearchJump & { page: HistoryPage }
  centerMessages: boolean
  start: number
  end: number
  hideThinking: boolean
  hideToolBlocks: boolean
}) {
  const [page, setPage] = React.useState(result.page)
  const [loading, setLoading] = React.useState(false)
  const from = Math.max(start, page.offset)
  const to = Math.min(end, page.offset + page.items.length)
  // Group subscriptions cache by store revision, so extend the same store.
  const items = React.useMemo(
    () => page.items.slice(from - page.offset, to - page.offset),
    [page, from, to]
  )
  const [store] = React.useState(() => createConversationItemsStore(items))
  React.useLayoutEffect(() => store.setItems(items), [items, store])
  async function extend(earlier: boolean) {
    const after = earlier ? Math.max(start, from - 50) : to
    const limit = earlier ? from - after : Math.min(50, end - to)
    setLoading(true)
    try {
      const next = await result.load(after, limit)
      if (next.offset !== after || next.items.length !== limit)
        throw new Error("History changed")
      setPage(
        earlier
          ? { offset: after, items: [...next.items, ...page.items] }
          : { offset: page.offset, items: [...page.items, ...next.items] }
      )
    } catch {
      toast.error("Could not load more messages")
    } finally {
      setLoading(false)
    }
  }
  const button = (earlier: boolean, count: number) => (
    <div className="flex justify-center pt-4">
      <Button
        size="sm"
        variant="ghost"
        disabled={loading}
        onClick={() => void extend(earlier)}
      >
        Load {earlier ? "earlier" : "later"} messages ({count.toLocaleString()})
      </Button>
    </div>
  )
  return (
    <>
      {from > start && button(true, from - start)}
      <ConversationHistoryHead
        centerMessages={centerMessages}
        hideThinking={hideThinking}
        hideToolBlocks={hideToolBlocks}
        store={store}
      />
      {to < end && button(false, end - to)}
    </>
  )
}

function AppShellConversationScroller({
  children,
  centerMessages,
  conversationItemsStore,
  emptyState,
  head,
  hideThinking,
  hideToolBlocks,
  historyLoad,
  isAgentViewLoading,
  onLoadHistory,
  onUnloadHistory,
  onPrefetchHistoryHead,
  ref,
  agentState,
  viewportElementRef,
}: AppShellConversationFrameProps) {
  const [selection, setSearch] = React.useState<SearchJump>()
  const search =
    selection?.agentId === agentState.agentId ? selection : undefined
  const {
    jumpStateStore,
    jumpToElement,
    jumpToNextMessage,
    jumpToMessageBefore,
    messageInView,
    scrollConversationToBottom,
    scrollConversationToTop,
    setViewport,
    takeOverScroll,
    viewport,
  } = useAppShellMessageScroll()
  const machineId = useMachineId()
  const previewAvailable = useMachineFeature("browser")
  const pullRequests = useMachineFeature("github-prs")
  const queryClient = useQueryClient()
  const { viewerContextId } = useToolRenderContext()
  const onLinkClick = (event: React.MouseEvent) => {
    openConversationGitHubLink(
      event,
      // The agent header reads it. Until then, the browser opens the link.
      pullRequests
        ? queryClient.getQueryData<GhRepo>(
            smithQueryKeys.ghRepo(viewerContextId, normalizeCwd(agentState.cwd))
          )
        : undefined,
      (item) => openGitHubItem(machineId, item)
    )
    void openConversationDevLink(
      event,
      machineId,
      previewAvailable && agentState.agentId
        ? { agentId: agentState.agentId, cwd: normalizeCwd(agentState.cwd) }
        : undefined
    )
  }
  const canLoadHistoryHead = useMachineFeature("conversation-history-after")
  const olderAtStart =
    !agentState.draft &&
    agentState.historyOffset > 0 &&
    agentState.headCount === 0
  const canLoadFirst = canLoadHistoryHead && olderAtStart
  const gapCount = historyGapCount(
    agentState.headCount,
    agentState.historyOffset
  )

  const showTarget = React.useEffectEvent(
    (result: SearchJump, view: HTMLElement, signal: AbortSignal) => {
      const key = CSS.escape(result.item.renderKey || result.hit.id)
      // Intermediate replies and tool output may both be inside a folded
      // work group. Mount their blocks before measuring the destination.
      const expand = (parent: Element | null) => {
        const trigger = parent?.querySelector<HTMLElement>(
          "[data-conversation-tool-collapsible-trigger]"
        )
        if (trigger?.getAttribute("aria-expanded") === "false")
          flushSync(() => trigger.click())
      }
      // The work of a finished turn, then the groups of steps in it.
      for (let level = 0; level < 2; level += 1)
        for (const group of view.querySelectorAll(
          `[data-work-items~="${key}"]`
        ))
          expand(group)
      const rows = Array.from(
        view.querySelectorAll<HTMLElement>(
          `[data-search-message="${key}"], [data-conversation-assistant-block-key^="${key}/"]`
        )
      )
      const query = result.query.toLowerCase()
      const block =
        result.item.kind === "assistant" &&
        result.item.blocks.find(
          (part) =>
            part.type === "tool" &&
            (result.hit.callId
              ? part.callId === result.hit.callId
              : part.output.toLowerCase().includes(query) ||
                part.name?.toLowerCase().includes(query))
        )
      const tool =
        result.hit.role === "tool" &&
        block &&
        block.type === "tool" &&
        block.callId
          ? view.querySelector<HTMLElement>(
              `[data-tool-call-id="${CSS.escape(block.callId)}"]`
            )
          : null
      const target =
        tool ??
        rows.find((row) => row.textContent?.toLowerCase().includes(query)) ??
        rows.find(
          (row) =>
            row.dataset.conversationAssistantBlockType ===
            (result.hit.role === "tool" ? "tool" : "text")
        ) ??
        rows.find((row) => row.offsetHeight > 0) ??
        rows[0]
      if (!target) {
        toast.error(
          result.hit.role === "tool"
            ? "Show tool blocks to view this match"
            : "Message is no longer visible"
        )
        return
      }
      // A text match can be in the details of the call; what a known call
      // shows is outside of them.
      if (result.hit.role === "tool" && !result.hit.callId) expand(target)
      jumpToElement(target)
      // The scroller compensates for changes above the live tail, including
      // the height animation of a work group. Keep the match anchored through
      // that first layout, but hand control back on any user input.
      const settling = new AbortController()
      const stop = () => settling.abort()
      const options = { signal: settling.signal, passive: true }
      signal.addEventListener("abort", stop, options)
      for (const event of ["wheel", "touchstart", "pointerdown", "keydown"]) {
        window.addEventListener(
          event,
          (e) => {
            if (e.isTrusted) stop()
          },
          options
        )
      }
      let frame = 0
      const observer = new ResizeObserver(() => {
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => {
          if (!settling.signal.aborted && target.isConnected)
            jumpToElement(target)
        })
      })
      observer.observe(
        target.closest("[data-conversation-history-head], [data-work-items]") ??
          target
      )
      const timeout = window.setTimeout(stop, 800)
      settling.signal.addEventListener("abort", () => {
        observer.disconnect()
        cancelAnimationFrame(frame)
        window.clearTimeout(timeout)
      })
      target.animate(
        [
          { backgroundColor: "rgba(245,180,25,.38)" },
          { backgroundColor: "rgba(245,180,25,.18)", offset: 0.7 },
          { backgroundColor: "transparent" },
        ],
        { duration: 2600 }
      )
    }
  )
  React.useLayoutEffect(() => {
    if (!search || !viewport) return
    const controller = new AbortController()
    const frame = requestAnimationFrame(() =>
      showTarget(search, viewport, controller.signal)
    )
    return () => {
      cancelAnimationFrame(frame)
      controller.abort()
    }
  }, [search, viewport])

  // A jump to the first message of a long conversation loads the first
  // page (the head) and scrolls to it when its rows show. Clicks while it
  // loads do nothing. A head that loaded before (see
  // `history-head-prefetch.ts`) shows in the click: `flushSync` commits its
  // rows, and the head scrolls to the top when they mount
  // (`HistoryHeadShownContext`), before the frame paints.
  const scrollToTopWhenHeadShowsRef = React.useRef(false)
  const scrollToTopRef = React.useRef(scrollConversationToTop)
  React.useLayoutEffect(() => {
    scrollToTopRef.current = scrollConversationToTop
  })
  const [onHeadShown] = React.useState(() => () => {
    if (!scrollToTopWhenHeadShowsRef.current) return
    scrollToTopWhenHeadShowsRef.current = false
    scrollToTopRef.current()
  })
  const jumpToFirstMessage = () => {
    if (!canLoadFirst) {
      scrollConversationToTop()
      return
    }
    if (scrollToTopWhenHeadShowsRef.current) return
    takeOverScroll()
    scrollToTopWhenHeadShowsRef.current = true
    let loading: Promise<boolean> = Promise.resolve(false)
    flushSync(() => {
      loading = onLoadHistory("first")
    })
    void loading.then((applied) => {
      if (applied || !scrollToTopWhenHeadShowsRef.current) return
      // The page did not load: scroll to the top of what is loaded.
      scrollToTopWhenHeadShowsRef.current = false
      scrollConversationToTop()
    })
  }
  const scrollToTopAfterHeadShows = React.useEffectEvent(() => {
    onHeadShown()
  })
  React.useLayoutEffect(() => {
    if (!scrollToTopWhenHeadShowsRef.current || agentState.headCount === 0) {
      return
    }
    // The head rows render after this effect, from their store, and scroll
    // when they mount. When they show no row, scroll in the next frame.
    window.requestAnimationFrame(() => scrollToTopAfterHeadShows())
  }, [agentState.headCount])

  React.useLayoutEffect(() => {
    if (viewportElementRef) viewportElementRef.current = viewport
  }, [viewport, viewportElementRef])

  // The previous message can be far above the loaded rows, for example in a
  // long turn: load older pages until it shows, then jump.
  const [seekingPrevious, setSeekingPrevious] = React.useState(false)
  // The view can move while pages load, so the jump keeps where it started.
  const seekFromRef = React.useRef<HTMLElement | null>(null)
  const jumpToPreviousMessage = () => {
    if (seekingPrevious) return
    seekFromRef.current = messageInView()
    if (!jumpToMessageBefore(seekFromRef.current, olderAtStart)) {
      setSeekingPrevious(true)
    }
  }
  const seekPrevious = React.useEffectEvent(() => {
    if (jumpToMessageBefore(seekFromRef.current, olderAtStart)) {
      setSeekingPrevious(false)
      return
    }
    // A page that loads now renders this again.
    if (historyLoad !== null) return
    void onLoadHistory("older").then((applied) => {
      if (!applied) setSeekingPrevious(false)
    })
  })
  React.useEffect(() => {
    if (!seekingPrevious) return
    // The rows of a page render before this frame.
    const frame = window.requestAnimationFrame(() => seekPrevious())
    return () => window.cancelAnimationFrame(frame)
  }, [seekingPrevious, historyLoad, agentState.historyOffset])
  /** Another jump, or a sent message, ends the search. */
  const endingSeek = (jump: () => void) => () => {
    setSeekingPrevious(false)
    jump()
  }

  const cutRef = React.useRef<{ stop: () => void } | null>(null)
  const cutConversation = (items: Array<ConversationItem>, from?: Element) => {
    cutRef.current?.stop()
    const content = viewport?.querySelector<HTMLElement>(
      '[data-slot="message-scroller-content"]'
    )
    let row = from ?? null
    while (row && row.parentElement !== content) row = row.parentElement
    const shown = conversationItemsStore.getSnapshot().items
    if (
      !viewport ||
      !content ||
      !row ||
      shown.length - items.length <= CUT_HIDE_ITEMS
    ) {
      conversationItemsStore.setItems(items)
      return
    }
    // The rows from `row` on hide at once (see `styles.css`); they go after
    // the next frame. Each row gets the attribute: a rule
    // with a sibling selector (`~`) costs a walk back over the rows for each
    // row at each style update.
    const hidden: Array<Element> = []
    for (let next: Element | null = row; next; next = next.nextElementSibling) {
      next.setAttribute("data-smith-cut", "")
      hidden.push(next)
    }
    let frame = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = () => {
      window.cancelAnimationFrame(frame)
      clearTimeout(timer)
      for (const element of hidden) element.removeAttribute("data-smith-cut")
      if (cutRef.current === cut) cutRef.current = null
    }
    const cut = { stop }
    cutRef.current = cut
    const remove = () => {
      // Something else showed other items (a failed edit, another agent).
      if (conversationItemsStore.getSnapshot().items !== shown) {
        stop()
        return
      }
      const parent = content.parentNode
      const after = content.nextSibling
      const top = viewport.scrollTop
      // React keeps the content element; only its rows change.
      parent?.removeChild(content)
      flushSync(() => conversationItemsStore.setItems(items))
      parent?.insertBefore(content, after)
      if (viewport.scrollTop !== top) viewport.scrollTop = top
      stop()
    }
    // After the frame that shows the cut and the composer text.
    frame = window.requestAnimationFrame(() => {
      timer = setTimeout(remove, 0)
    })
  }
  React.useEffect(() => () => cutRef.current?.stop(), [])

  React.useImperativeHandle(
    ref,
    () => ({
      showSearchHit: setSearch,
      jumpToNextMessage,
      jumpToPreviousMessage,
      scrollConversationToBottom: () => {
        setSeekingPrevious(false)
        scrollConversationToBottom()
      },
      cutConversation,
    }),
    [
      jumpToNextMessage,
      jumpToPreviousMessage,
      scrollConversationToBottom,
      cutConversation,
    ]
  )

  return (
    <MessageScroller className="min-h-0 flex-1">
      <MessageScrollerViewport
        ref={setViewport}
        data-conversation-viewport="true"
        onClick={onLinkClick}
        onAuxClick={onLinkClick}
        aria-label="Conversation messages"
        className={cn(
          "overflow-x-hidden outline-none",
          VIEWPORT_PADDING_CLASS,
          centerMessages
            ? "[--column-side:calc(50%-40ch+1.25rem)]"
            : "[--column-side:0px]"
        )}
      >
        {isAgentViewLoading || agentState.headCount === 0 ? null : (
          <HistoryHeadShownContext value={onHeadShown}>
            {head}
          </HistoryHeadShownContext>
        )}
        {isAgentViewLoading ? null : search?.page &&
          search.hit.index >= agentState.headCount &&
          search.hit.index < agentState.historyOffset ? (
          <SearchHistoryRows
            key={search.hit.id}
            result={{ ...search, page: search.page }}
            centerMessages={centerMessages}
            start={agentState.headCount}
            end={agentState.historyOffset}
            hideThinking={hideThinking}
            hideToolBlocks={hideToolBlocks}
          />
        ) : gapCount > 0 ? (
          <ConversationHistoryGap
            centerMessages={centerMessages}
            count={gapCount}
            historyLoad={historyLoad}
            onLoadHistory={onLoadHistory}
            viewport={viewport}
          />
        ) : agentState.historyOffset > 0 && agentState.headCount === 0 ? (
          <ConversationEarlierMessages
            isLoading={historyLoad !== null}
            onLoad={async () => {
              await onLoadHistory("older")
            }}
            viewport={viewport}
          />
        ) : null}
        <MessageScrollerContent
          aria-busy={agentState.streaming}
          // `overflow-y-clip`: see `glideNewRow`.
          className="gap-4 overflow-y-clip pt-4 pb-(--conversation-bottom,16px)"
        >
          {isAgentViewLoading ? null : children}
        </MessageScrollerContent>
      </MessageScrollerViewport>

      {emptyState}

      {isAgentViewLoading ? null : (
        <ConversationHistoryUnloader
          agentState={agentState}
          conversationItemsStore={conversationItemsStore}
          // While older messages load for a jump, the reader is still at the
          // end: they must not go again.
          loading={historyLoad !== null || seekingPrevious}
          onUnload={(start) => {
            setSearch(undefined)
            onUnloadHistory(start)
          }}
          viewport={viewport}
        />
      )}

      {!isAgentViewLoading ? (
        <ConversationJumpButtons
          canLoadFirst={canLoadFirst}
          centerMessages={centerMessages}
          conversationItemsStore={conversationItemsStore}
          draft={agentState.draft}
          firstLoading={historyLoad === "first"}
          jumpStateStore={jumpStateStore}
          onFirst={endingSeek(jumpToFirstMessage)}
          onFirstIntent={onPrefetchHistoryHead}
          onLatest={endingSeek(scrollConversationToBottom)}
          onNext={endingSeek(jumpToNextMessage)}
          onPrevious={jumpToPreviousMessage}
          olderAtStart={olderAtStart}
          previousLoading={seekingPrevious}
          streaming={agentState.streaming}
        />
      ) : null}
    </MessageScroller>
  )
}

/** Only the spinner, without a text. */
function isWorkingSpinner({ label }: AppShellWorkingState) {
  return label.trim() === "" || label === WORKING_LABEL
}

function AppShellMessagesWorkingIndicator({
  onCancel,
  state,
}: {
  onCancel?: () => void
  state: AppShellWorkingState
}) {
  const working = isWorkingSpinner(state)
  const compacting = Boolean(state.cancelable)

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex w-full items-start gap-2 text-sm text-muted-foreground"
    >
      <div className="min-w-0 flex-1">
        <div className="flex min-h-5 min-w-0 items-center justify-start gap-2">
          <div className="min-w-0 shrink-0">
            {state.done ? (
              <div className="font-medium text-foreground">Done</div>
            ) : state.error ? (
              <div className="font-medium text-destructive">{state.label}</div>
            ) : working ? (
              <span className="flex size-4 items-center justify-center">
                <Spinner
                  size="xs"
                  aria-label="Working"
                  data-working-spinner="true"
                />
              </span>
            ) : (
              <span className="flex items-center gap-2">
                <Spinner size="xs" />
                <span className="leading-5">{state.label}</span>
                {state.startedAt !== undefined ? (
                  <Elapsed
                    // A screen reader must not read each second.
                    aria-live="off"
                    className="leading-5 tabular-nums"
                    startedAt={state.startedAt}
                  />
                ) : null}
              </span>
            )}
          </div>
          {compacting && !state.done && !state.error && onCancel ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              className="gap-1.5 text-xs"
              onClick={onCancel}
            >
              Cancel
              <Kbd>Esc</Kbd>
            </Button>
          ) : null}
        </div>
        {state.summary ? (
          <div className="truncate text-muted-foreground">{state.summary}</div>
        ) : null}
      </div>
    </div>
  )
}

/**
 * The keys of the messages that waited in the queue. Such a message takes
 * the place of its waiting row, so it does not go to the top of the view.
 */
const DeliveredKeysContext = React.createContext<ReadonlySet<string>>(new Set())

// The head rows sit above the scroller content (see `ConversationHistoryHead`),
// so they are plain elements: the scroller must not see them as its rows.
const ConversationPlainRowsContext = React.createContext(false)

/** Called when the head rows mount (see `jumpToFirstMessage`). */
const HistoryHeadShownContext = React.createContext<() => void>(() => {})

function ConversationRow({
  children,
  className,
  messageId,
  scrollAnchor,
}: {
  children: React.ReactNode
  className: string
  messageId: string
  scrollAnchor?: boolean
}) {
  const plain = React.useContext(ConversationPlainRowsContext)
  if (plain) {
    return <div className={cn("min-w-0 shrink-0", className)}>{children}</div>
  }
  return (
    <MessageScrollerItem
      messageId={messageId}
      scrollAnchor={scrollAnchor}
      className={className}
    >
      {children}
    </MessageScrollerItem>
  )
}

// Paint containment from content-visibility clips list markers and other
// content that overflows the row, so rows stay fully painted.
// The working footer can share the last row, so rows stack with a gap.
const conversationItemClassName =
  "flex flex-col gap-4 [content-visibility:visible]"

function ConversationGroupView({
  className,
  group,
  hideFooter,
  hideThinking,
  hideToolBlocks,
  messageId,
  store,
  turnRunning,
  workingFooter,
}: {
  className: string
  group: RenderConversationGroupDescriptor
  hideFooter: boolean
  hideThinking: boolean
  hideToolBlocks: boolean
  messageId: string
  store: ConversationItemsStore
  /** The agent works, and this is the last group. */
  turnRunning?: boolean
  workingFooter?: React.ReactNode
}) {
  if (group.kind === "compaction") {
    // The pending row and the summary row share this element, so keep the
    // same element type at the root for both.
    return (
      <ConversationRow
        messageId={messageId}
        scrollAnchor
        className={conversationItemClassName}
      >
        {group.pending ? null : (
          <ConversationAssistantGroupView
            className={className}
            groupKey={group.key}
            hideFooter={hideFooter}
            hideThinking={hideThinking}
            hideToolBlocks={hideToolBlocks}
            store={store}
          />
        )}
        {workingFooter}
      </ConversationRow>
    )
  }

  if (group.kind === "question") {
    return (
      <ConversationQuestionGroupRow
        className={className}
        groupKey={group.key}
        hideThinking={hideThinking}
        hideToolBlocks={hideToolBlocks}
        messageId={messageId}
        store={store}
        workingFooter={workingFooter}
      />
    )
  }

  if (group.kind === "user") {
    return (
      <ConversationUserGroupRow
        className={className}
        itemKey={group.itemKey}
        messageId={messageId}
        store={store}
        workingFooter={workingFooter}
      />
    )
  }

  return (
    <ConversationRow
      messageId={messageId}
      className={cn(
        conversationItemClassName,
        // The spinner is where the next row of steps comes: as close to the
        // text before it as that row (`AssistantStepsGroup`). After a message
        // of the user, that row starts a new item, at the full gap.
        "[&>*+[data-working-spinner-row]]:-mt-2",
        // A hidden row has no gap: it stays only so that the question row
        // after it is a new row for the scroller.
        group.hidden && !workingFooter && "hidden"
      )}
    >
      <LiveStepsScope>
        <ConversationAssistantGroupView
          className={className}
          groupKey={group.key}
          hideFooter={hideFooter}
          hideThinking={hideThinking}
          hideToolBlocks={hideToolBlocks}
          store={store}
          turnRunning={turnRunning}
        />
        {workingFooter}
      </LiveStepsScope>
    </ConversationRow>
  )
}

/**
 * An answered question. The answer is a turn of the user, so the row is a
 * scroll anchor and a target of the jumps between messages, like a user
 * message. When the tool blocks are hidden, the row shows nothing.
 */
function ConversationQuestionGroupRow({
  className,
  groupKey,
  hideThinking,
  hideToolBlocks,
  messageId,
  store,
  workingFooter,
}: {
  className: string
  groupKey: string
  hideThinking: boolean
  hideToolBlocks: boolean
  messageId: string
  store: ConversationItemsStore
  workingFooter?: React.ReactNode
}) {
  const markerRef = React.useRef<HTMLDivElement>(null)
  const stays = useNewTurn(markerRef)
  return (
    <ConversationRow
      messageId={messageId}
      scrollAnchor={!stays}
      className={conversationItemClassName}
    >
      <div ref={markerRef} data-user-message-anchor="true">
        <ConversationAssistantGroupView
          className={className}
          groupKey={groupKey}
          hideFooter
          hideThinking={hideThinking}
          hideToolBlocks={hideToolBlocks}
          store={store}
        />
      </div>
      {workingFooter}
    </ConversationRow>
  )
}

/**
 * A user message is a scroll anchor: when the user sends it, the view
 * scrolls it to the top, but not while there is room for the answer below it
 * (`useNewTurn`). A notice of an agent or a job is not, so it does
 * not move the view. A message from the queue is not either: the user sent it
 * before, and it is in view or not, as it was while it waited.
 */
function ConversationUserGroupRow({
  className,
  itemKey,
  messageId,
  store,
  workingFooter,
}: {
  className: string
  itemKey: string
  messageId: string
  store: ConversationItemsStore
  workingFooter?: React.ReactNode
}) {
  const item = useConversationItem(store, itemKey)
  const userItem = item?.kind === "user" ? item : undefined
  const notice = Boolean(
    userItem && userItem.images.length === 0 && parseAgentNotice(userItem.text)
  )
  const deliveredKeys = React.useContext(DeliveredKeysContext)
  const [waited] = React.useState(() => deliveredKeys.has(itemKey))
  const markerRef = React.useRef<HTMLDivElement>(null)
  const stays = useNewTurn(markerRef, {
    skip: notice || waited,
    text: userItem?.text ?? "",
  })
  return (
    <ConversationRow
      messageId={messageId}
      scrollAnchor={!notice && !waited && !stays}
      className={conversationItemClassName}
    >
      {userItem ? (
        // A notice from another agent is a stop of the message jumps too,
        // but not the anchor of a sent message (`scrollAnchor`).
        <div
          ref={markerRef}
          data-user-message-anchor="true"
          data-search-message={itemKey}
          className={className}
        >
          <UserMessageCard item={userItem} />
        </div>
      ) : null}
      {workingFooter}
    </ConversationRow>
  )
}

function useConversationGroupParts(
  store: ConversationItemsStore,
  groupKey: string
) {
  return React.useSyncExternalStore(
    (listener) => store.subscribeGroupParts(groupKey, listener),
    () => store.getGroupParts(groupKey),
    () => store.getGroupParts(groupKey)
  )
}

function ConversationAssistantGroupView({
  className,
  groupKey,
  hideFooter,
  hideThinking,
  hideToolBlocks,
  store,
  turnRunning = false,
}: {
  className: string
  groupKey: string
  hideFooter: boolean
  hideThinking: boolean
  hideToolBlocks: boolean
  store: ConversationItemsStore
  turnRunning?: boolean
}) {
  const parts = useConversationGroupParts(store, groupKey)
  const [assistantMessagesStore] =
    React.useState<MutableAssistantMessagesStore>(() =>
      createMutableAssistantMessagesStore(
        assistantMessagesSnapshotFromStore({
          hideThinking,
          hideToolBlocks,
          parts,
          store,
        })
      )
    )

  React.useLayoutEffect(() => {
    const updateSnapshot = () => {
      assistantMessagesStore.setSnapshot(
        assistantMessagesSnapshotFromStore({
          hideThinking,
          hideToolBlocks,
          parts,
          store,
        })
      )
    }

    updateSnapshot()
    return store.subscribeItems(
      parts.map((part) => part.itemKey),
      updateSnapshot
    )
  }, [assistantMessagesStore, hideThinking, hideToolBlocks, parts, store])

  return (
    <AssistantMessagesStoreCard
      className={className}
      hideFooter={hideFooter}
      store={assistantMessagesStore}
      turnRunning={turnRunning}
    />
  )
}

function AppShellConversationItemGroups({
  centerMessages,
  compacting,
  conversationItemsStore,
  hideFooter,
  hideThinking,
  hideToolBlocks,
  streaming,
  workingFooter,
}: {
  centerMessages: boolean
  compacting: boolean
  conversationItemsStore: ConversationItemsStore
  hideFooter: boolean
  hideThinking: boolean
  hideToolBlocks: boolean
  streaming: boolean
  workingFooter: React.ReactNode
}) {
  const conversationMessageColumnClassName = centerMessages
    ? CONVERSATION_COLUMN_CLASS
    : "w-full"
  const conversationGroups = useConversationGroupDescriptors({
    store: conversationItemsStore,
    hideFooter,
    hideThinking,
    hideToolBlocks,
  })
  const { groups: renderedConversationGroups, rowKey } =
    usePendingCompactionRow(conversationGroups, compacting, streaming)
  // The layout effects of the rows run before this one.
  const lastRowRef = React.useRef<string | null>(null)
  const lastGroup = renderedConversationGroups.at(-1)
  const lastRowId = lastGroup ? rowKey(lastGroup) : ""
  React.useLayoutEffect(() => {
    lastRowRef.current = lastRowId
  }, [lastRowId])

  if (renderedConversationGroups.length === 0) {
    return (
      <MessageScrollerItem
        messageId="working-footer"
        className={conversationItemClassName}
      >
        {workingFooter}
      </MessageScrollerItem>
    )
  }

  const lastGroupIndex = renderedConversationGroups.length - 1

  // The working footer renders inside the last row, not as a row of its own.
  // The scroller looks for a new turn only after the rows it already knows,
  // so a footer row at the end would hide the new user message from it.
  return (
    <ConversationLastRowContext value={lastRowRef}>
      {renderedConversationGroups.map((group, index) => (
        <ConversationGroupView
          key={rowKey(group)}
          className={conversationMessageColumnClassName}
          group={group}
          hideFooter={hideFooter}
          hideThinking={hideThinking}
          hideToolBlocks={hideToolBlocks}
          messageId={rowKey(group)}
          store={conversationItemsStore}
          turnRunning={streaming && index === lastGroupIndex}
          workingFooter={index === lastGroupIndex ? workingFooter : null}
        />
      ))}
    </ConversationLastRowContext>
  )
}

/**
 * The first items of a long conversation, after a jump to the first
 * message. They sit above the scroller content, like the "Load earlier
 * messages" row: the scroller looks for new turns in the rows that come
 * after the rows it knows, and keeps the reader in place only when rows
 * come before its first row. Head rows that go in above the gap are neither.
 */
function ConversationHistoryHead({
  centerMessages,
  hideThinking,
  hideToolBlocks,
  store,
}: {
  centerMessages: boolean
  hideThinking: boolean
  hideToolBlocks: boolean
  store: ConversationItemsStore
}) {
  const groups = useConversationGroupDescriptors({
    store,
    hideFooter: false,
    hideThinking,
    hideToolBlocks,
  })
  const onShown = React.use(HistoryHeadShownContext)
  const shown = groups.length > 0
  React.useLayoutEffect(() => {
    if (shown) onShown()
  }, [shown, onShown])
  if (groups.length === 0) return null
  const columnClassName = centerMessages ? CONVERSATION_COLUMN_CLASS : "w-full"

  return (
    <ConversationPlainRowsContext value>
      <div
        data-conversation-history-head="true"
        className="flex flex-col gap-4 pt-4"
      >
        {groups.map((group) => (
          <ConversationGroupView
            key={group.key}
            className={columnClassName}
            group={group}
            hideFooter={false}
            hideThinking={hideThinking}
            hideToolBlocks={hideToolBlocks}
            messageId={group.key}
            store={store}
          />
        ))}
      </div>
    </ConversationPlainRowsContext>
  )
}

function AppShellConversationEmptyState({
  awaitingFirstTurn,
  conversationItemsStore,
  draft,
  cwd,
  isAgentViewLoading,
  isSubmitting,
  streaming,
  workingStateStore,
}: {
  awaitingFirstTurn: boolean
  conversationItemsStore: ConversationItemsStore
  draft: boolean
  cwd?: string
  isAgentViewLoading: boolean
  isSubmitting: boolean
  streaming: boolean
  workingStateStore: SmithStore<AppShellWorkingState | null>
}) {
  const hasMessages = useConversationHasMessages(conversationItemsStore)
  const hasAssistantOutput = useConversationHasAssistantOutput(
    conversationItemsStore
  )
  const workingState = useSelector(workingStateStore)
  const displayedWorkingState =
    workingState ||
    (hasAssistantOutput
      ? {
          label: "Done",
          done: true,
        }
      : null)
  const showConversationLoadingState = Boolean(
    isAgentViewLoading ||
    (!draft &&
      !hasMessages &&
      (isSubmitting ||
        awaitingFirstTurn ||
        streaming ||
        Boolean(displayedWorkingState)))
  )
  const conversationLoadingLabel = isAgentViewLoading
    ? "Loading agent…"
    : displayedWorkingState && !displayedWorkingState.done
      ? displayedWorkingState.label
      : "Loading…"

  if (showConversationLoadingState) {
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 py-10 text-sm text-muted-foreground">
        <Spinner />
        {conversationLoadingLabel ? (
          <div>{conversationLoadingLabel}</div>
        ) : null}
      </div>
    )
  }

  if (hasMessages) return null

  return (
    <div className="absolute inset-0">
      <NewAgentGreeting project={cwd?.trim() ?? ""} />
    </div>
  )
}

function AppShellConversationWorkingFooter({
  centerMessages,
  conversationItemsStore,
  onCancelCompaction,
  workingStateStore,
}: {
  centerMessages: boolean
  conversationItemsStore: ConversationItemsStore
  onCancelCompaction: () => void
  workingStateStore: SmithStore<AppShellWorkingState | null>
}) {
  const hasMessages = useConversationHasMessages(conversationItemsStore)
  const conversationMessageColumnClassName = centerMessages
    ? CONVERSATION_COLUMN_CLASS
    : "w-full"
  // The spinner stays for the whole turn, here or in the row of steps, so the
  // long gaps between steps never look idle.
  const workingState = useSelector(workingStateStore)

  const liveSteps = useHasLiveSteps()

  if (!hasMessages || !workingState) return null
  const spinner = isWorkingSpinner(workingState)
  // The spinner of the row of steps shows the work. No empty box stays here:
  // it would have a gap above it.
  if (spinner && liveSteps) return null
  // It waits for the user: the card of the question says so.
  if (
    !spinner &&
    !workingState.cancelable &&
    !workingState.done &&
    !workingState.error
  )
    return null

  return (
    <div
      className={conversationMessageColumnClassName}
      data-working-spinner-row={spinner || undefined}
    >
      <AppShellMessagesWorkingIndicator
        onCancel={onCancelCompaction}
        state={workingState}
      />
    </div>
  )
}

function AppShellConversationMessageStack({
  centerMessages,
  conversationItemsStore,
  hideToolBlocks,
  agentStore,
  workingFooter,
  workingStateStore,
}: {
  centerMessages: boolean
  conversationItemsStore: ConversationItemsStore
  hideToolBlocks: boolean
  agentStore: SmithStore<AgentState>
  workingFooter: React.ReactNode
  workingStateStore: SmithStore<AppShellWorkingState | null>
}) {
  const hideThinking = useSelector(
    agentStore,
    (agentState) => agentState.hideThinkingBlock
  )
  const compacting = useSelector(
    workingStateStore,
    (workingState) => workingState?.label === COMPACT_WORKING_LABEL
  )
  const streaming = useSelector(
    agentStore,
    (agentState) => agentState.streaming
  )
  const hasMessages = useConversationHasMessages(conversationItemsStore)
  if (!hasMessages) return null

  return (
    <AppShellConversationItemGroups
      centerMessages={centerMessages}
      compacting={compacting}
      conversationItemsStore={conversationItemsStore}
      hideFooter={false}
      hideThinking={hideThinking}
      hideToolBlocks={hideToolBlocks}
      streaming={streaming}
      workingFooter={workingFooter}
    />
  )
}

export const AppShellAgentConversation = React.memo(
  function AppShellAgentConversation({
    actionsRef,
    awaitingFirstTurn,
    composerPanelRef,
    composerStore,
    conversationFrameRef,
    conversationItemsStore,
    displaySettingsStore,
    historyLoad,
    isAgentViewLoading,
    isSubmitting,
    onCancelCompaction,
    onLoadHistory,
    onUnloadHistory,
    onPrefetchHistoryHead,
    agentStore,
    queueRef,
    workingStateStore,
  }: {
    actionsRef: React.RefObject<AppShellComposerActions>
    awaitingFirstTurn: boolean
    composerPanelRef: React.RefObject<ComposerPanelHandle | null>
    composerStore: SmithStore<AppShellComposerSnapshot>
    conversationFrameRef: React.RefObject<AppShellConversationFrameHandle | null>
    conversationItemsStore: ConversationItemsStore
    displaySettingsStore: SmithStore<AppShellDisplaySettingsState>
    historyLoad: HistoryLoadKind | null
    isAgentViewLoading: boolean
    isSubmitting: boolean
    onCancelCompaction: () => void
    onLoadHistory: (kind: HistoryLoadKind) => Promise<boolean>
    onUnloadHistory: (start: ConversationItem) => void
    onPrefetchHistoryHead: () => void
    agentStore: SmithStore<AgentState>
    queueRef: React.RefObject<ConversationQueueHandle | null>
    workingStateStore: SmithStore<AppShellWorkingState | null>
  }) {
    const agentState = useAppShellConversationAgentState(agentStore)
    const { autoScrollEnabled, centerMessages, hideToolBlocks } =
      useSelector(displaySettingsStore)
    const hideThinking = useSelector(
      agentStore,
      (currentAgentState) => currentAgentState.hideThinkingBlock
    )

    React.useLayoutEffect(() => {
      conversationItemsStore.setItems(agentStore.state.items)
    }, [conversationItemsStore, hideThinking, hideToolBlocks, agentStore])

    const headItems = useSelector(
      agentStore,
      (currentAgentState) => currentAgentState.headItems
    )
    const [headItemsStore] = React.useState<ConversationItemsStore>(() =>
      createConversationItemsStore(agentStore.state.headItems)
    )
    React.useLayoutEffect(() => {
      headItemsStore.setItems(headItems)
    }, [headItems, headItemsStore, hideThinking, hideToolBlocks])

    const [deliveredKeys] = React.useState(() => new Set<string>())

    // One image gallery for the conversation. It reads the items only when
    // it opens (and while it is open), not on each update.
    const [imageGallery] = React.useState<ConversationImageGalleryStore>(() =>
      createConversationImageGalleryStore(() => {
        const { headItems: head, items } = agentStore.state
        return collectConversationImages(
          head.length > 0 ? [...head, ...items] : items,
          { hideToolBlocks: displaySettingsStore.state.hideToolBlocks }
        )
      })
    )

    return (
      <ConversationImageGalleryProvider value={imageGallery}>
        <AppShellConversationFrame
          ref={conversationFrameRef}
          autoScrollEnabled={autoScrollEnabled}
          hideThinking={hideThinking}
          hideToolBlocks={hideToolBlocks}
          centerMessages={centerMessages}
          conversationItemsStore={conversationItemsStore}
          head={
            <ConversationHistoryHead
              centerMessages={centerMessages}
              hideThinking={hideThinking}
              hideToolBlocks={hideToolBlocks}
              store={headItemsStore}
            />
          }
          historyLoad={historyLoad}
          isAgentViewLoading={isAgentViewLoading}
          onLoadHistory={onLoadHistory}
          onUnloadHistory={onUnloadHistory}
          onPrefetchHistoryHead={onPrefetchHistoryHead}
          agentState={agentState}
          emptyState={
            <AppShellConversationEmptyState
              awaitingFirstTurn={awaitingFirstTurn}
              conversationItemsStore={conversationItemsStore}
              cwd={agentState.cwd}
              draft={agentState.draft}
              isAgentViewLoading={isAgentViewLoading}
              isSubmitting={isSubmitting}
              streaming={agentState.streaming}
              workingStateStore={workingStateStore}
            />
          }
        >
          <DeliveredKeysContext value={deliveredKeys}>
            <AppShellConversationMessageStack
              centerMessages={centerMessages}
              conversationItemsStore={conversationItemsStore}
              hideToolBlocks={hideToolBlocks}
              agentStore={agentStore}
              workingFooter={
                <AppShellConversationWorkingFooter
                  centerMessages={centerMessages}
                  conversationItemsStore={conversationItemsStore}
                  onCancelCompaction={onCancelCompaction}
                  workingStateStore={workingStateStore}
                />
              }
              workingStateStore={workingStateStore}
            />
          </DeliveredKeysContext>
          <ConversationQueue
            ref={queueRef}
            actionsRef={actionsRef}
            agentStore={agentStore}
            autoScroll={autoScrollEnabled}
            className={centerMessages ? CONVERSATION_COLUMN_CLASS : "w-full"}
            composerPanelRef={composerPanelRef}
            composerStore={composerStore}
            deliveredKeys={deliveredKeys}
            itemsStore={conversationItemsStore}
          />
        </AppShellConversationFrame>
        <ConversationImageGalleryView
          agentStore={agentStore}
          store={imageGallery}
        />
      </ConversationImageGalleryProvider>
    )
  }
)
