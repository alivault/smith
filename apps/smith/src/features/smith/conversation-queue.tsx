import * as React from "react"
import { flushSync } from "react-dom"
import {
  GripVerticalIcon,
  ListEndIcon,
  ListStartIcon,
  PencilIcon,
  PlayIcon,
  Trash2Icon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { MessageFooter } from "@/components/ui/message"
import { MessageScrollerTail } from "@/components/ui/message-scroller"
import { TitleTooltip } from "@/components/ui/tooltip"
import type {
  AppShellComposerActions,
  AppShellComposerSnapshot,
} from "@/features/smith/app-shell-composer-state"
import type { ConversationItemsStore } from "@/features/smith/app-shell-conversation-store"
import type { ComposerPanelHandle } from "@/features/smith/composer-panel"
import { QueuedMessageEdit } from "@/features/smith/conversation-queue-edit"
import { glideNewRow } from "@/features/smith/message-glide"
import {
  createConversationQueue,
  type ConversationQueueState,
} from "@/features/smith/conversation-queue-state"
import { conversationItemKey } from "@/features/smith/conversation-segments"
import {
  keepNoticeOpen,
  UserMessageCard,
} from "@/features/smith/conversation-view"
import {
  formatShortcutLabel,
  isTouchOnlyDevice,
} from "@/features/smith/keyboard-shortcuts"
import { useMachineReadOnly } from "@/features/smith/machine-store"
import {
  isHeldPendingId,
  isOptimisticPendingId,
  laneRows,
  mostRecentQueueKey,
  queueStep,
  type QueueLane,
  type QueueRow,
  type SentPrompt,
} from "@/features/smith/pending-queue"
import {
  useSelector,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import { useQueueDrag } from "@/features/smith/use-queue-drag"
import {
  animateQueueRows,
  useQueueScroll,
} from "@/features/smith/use-queue-scroll"
import type { AgentState, ConversationItem } from "@/lib/smith"
import { parseAgentNotice } from "@/lib/smith/agent-notice"
import { useMachineId } from "@/lib/smith/machine-context"
import { toast } from "@/lib/smith/toast"
import { cn } from "@/lib/utils"

export type ConversationQueueHandle = {
  /**
   * Edit the message that the user queued last, or focus the open edit.
   * False when there is none.
   */
  beginEditing: () => boolean
  /**
   * Enter on an empty composer: start a paused queue, or send the oldest
   * follow-up as a steer now. False when there is nothing to do.
   */
  runEmptyEnter: () => boolean
}

const LANES: Array<{ lane: QueueLane; title: string }> = [
  { lane: "steer", title: "Steer" },
  { lane: "followUp", title: "Follow-up" },
]

const EDIT_SHORTCUT = "Alt+ArrowUp"

function laneTitle(lane: QueueLane) {
  return LANES.find((entry) => entry.lane === lane)!.title
}

/** A report of an agent, a job, a watch or a timer: not of the user. */
function isNotice(row: { text: string; images: ReadonlyArray<unknown> }) {
  return row.images.length === 0 && parseAgentNotice(row.text) !== null
}

type ConversationQueueProps = {
  actionsRef: React.RefObject<AppShellComposerActions>
  agentStore: SmithStore<AgentState>
  autoScroll: boolean
  className: string
  composerPanelRef: React.RefObject<ComposerPanelHandle | null>
  composerStore: SmithStore<AppShellComposerSnapshot>
  /** The keys of the messages that waited here (see `queueSourceOf`). */
  deliveredKeys: Set<string>
  itemsStore: ConversationItemsStore
  ref?: React.Ref<ConversationQueueHandle>
}

/**
 * The waiting messages, at the end of the conversation, below the answer
 * that streams. Each one is a normal message, faded. A thin line with a name
 * is above the messages that wait the same way. Without messages, nothing
 * shows.
 */
export function ConversationQueue(props: ConversationQueueProps) {
  const agentId = useSelector(
    props.agentStore,
    (agentState) => agentState.agentId
  )
  return (
    <MessageScrollerTail>
      {/* The queue, its edit and its keys belong to one agent. */}
      <AgentQueue key={agentId ?? ""} {...props} />
    </MessageScrollerTail>
  )
}

function lastSentKey(items: Array<ConversationItem>) {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!
    if (item.kind === "user" && !item.pendingId) {
      return conversationItemKey(item, index)
    }
  }
  return undefined
}

function sentAfter(
  items: Array<ConversationItem>,
  key: string | undefined
): Array<SentPrompt> {
  const sent: Array<SentPrompt> = []
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!
    if (item.kind !== "user" || item.pendingId) continue
    const itemKey = conversationItemKey(item, index)
    if (itemKey === key) return sent.toReversed()
    sent.push({ itemKey, text: item.text, imageCount: item.images.length })
  }
  // Another conversation, or the first message of a new one.
  return key === undefined ? sent.toReversed() : []
}

/** The queue of the shown agent, from the stores of the page. */
function createAgentQueue({
  actionsRef,
  agentStore,
  composerStore,
  deliveredKeys,
  itemsStore,
  machineId,
}: Pick<
  ConversationQueueProps,
  "actionsRef" | "agentStore" | "composerStore" | "deliveredKeys" | "itemsStore"
> & { machineId: string }) {
  const { agentId } = agentStore.state
  return createConversationQueue({
    getMessages: () =>
      composerStore.state.disabled || agentStore.state.agentId !== agentId
        ? null
        : composerStore.state.currentPendingMessages,
    subscribeMessages: (listener) => {
      const subscription = composerStore.subscribe(listener)
      return () => subscription.unsubscribe()
    },
    getLastSent: () => lastSentKey(itemsStore.getSnapshot().items),
    getSentAfter: (key) => sentAfter(itemsStore.getSnapshot().items, key),
    subscribeSent: itemsStore.subscribe,
    isDraft: () => agentStore.state.draft,
    target: () => actionsRef.current.pendingQueueTarget(),
    save: (target, rows, removedPendingIds, resume) => {
      const actions = actionsRef.current
      return actions.savePendingQueue(
        target,
        actions.savePendingDraftFollowUps(rows),
        removedPendingIds.filter((id) => !isOptimisticPendingId(id)),
        resume
      )
    },
    hold: (target) => actionsRef.current.holdPendingQueue(target),
    start: async () => actionsRef.current.startPendingQueue(),
    onDelivered: ({ key, itemKey }) => {
      deliveredKeys.add(itemKey)
      keepNoticeOpen(machineId, key, itemKey)
      const item = itemsStore.getItem(itemKey)
      if (item?.kind === "user" && !isNotice(item)) {
        actionsRef.current.noteDeliveredMessage(item.text, item.images.length)
      }
    },
    onEditLost: ({ text, images }) => {
      actionsRef.current.addToComposer(text, images)
      toast.info("The message left the queue before the save", {
        description: "Your edit is in the composer.",
      })
    },
  })
}

function AgentQueue({
  actionsRef,
  agentStore,
  autoScroll,
  className,
  composerPanelRef,
  composerStore,
  deliveredKeys,
  itemsStore,
  ref,
}: ConversationQueueProps) {
  const machineId = useMachineId()
  const [queue] = React.useState<ConversationQueueState>(() =>
    createAgentQueue({
      actionsRef,
      agentStore,
      composerStore,
      deliveredKeys,
      itemsStore,
      machineId,
    })
  )
  // A layout effect: a hidden shell that shows again (`Activity`) has the
  // present queue before the browser paints.
  React.useLayoutEffect(() => queue.attach(), [queue])
  const { rows, editKey, holding } = React.useSyncExternalStore(
    queue.subscribe,
    queue.getSnapshot,
    queue.getSnapshot
  )

  const machineReadOnly = useMachineReadOnly()
  const archived = useSelector(
    agentStore,
    (agentState) => Boolean(agentState.archived) && !agentState.draft
  )
  const canChange = !machineReadOnly && !archived
  // A stop holds the messages. An open edit does too, but that is no pause:
  // show what was true before it.
  const held = rows.some((row) => isHeldPendingId(row.pendingId))
  const [pausedBefore, setPausedBefore] = React.useState(held)
  if (!holding && pausedBefore !== held) setPausedBefore(held)
  const paused = holding ? pausedBefore : held
  // A message that is sent during an edit must not start the held queue.
  React.useLayoutEffect(() => {
    if (!holding) return
    const actions = actionsRef.current
    actions.setEditsQueue(true)
    return () => actions.setEditsQueue(false)
  }, [actionsRef, holding])

  const listRef = React.useRef<HTMLDivElement | null>(null)
  const [sorting, setSorting] = React.useState(false)
  const [said, setSaid] = React.useState("")
  const rowElement = (key: string | undefined) =>
    key
      ? (listRef.current?.querySelector<HTMLElement>(
          `[data-queue-row="${key}"]`
        ) ?? null)
      : null
  const scroll = useQueueScroll({
    autoScroll,
    listRef,
    pinned: () => (sorting ? listRef.current : rowElement(editKey)),
    shown: rows.length > 0,
  })

  // A message that the user queues comes into view. A report does not.
  const knownRef = React.useRef<Set<string> | null>(null)
  const revealNew = React.useEffectEvent((known: Set<string>) => {
    const queued = rows.findLast(
      (row) => isOptimisticPendingId(row.pendingId) && !known.has(row.key)
    )
    const element = rowElement(queued?.key)
    if (!element) return
    glideNewRow(element)
    scroll.revealQueued(element)
  })
  const drag = useQueueDrag({
    listRef,
    onSort: (next) => {
      flushSync(() => setSorting(next))
      scroll.hold(next ? listRef.current : rowElement(editKey))
    },
    onDrop: (key, place, clear) => {
      animateQueueRows(listRef.current, () => {
        move(key, place)
        clear()
        scroll.settle()
      })
    },
  })
  const refreshDrag = React.useEffectEvent(() => drag.refresh())
  React.useLayoutEffect(() => {
    if (knownRef.current) revealNew(knownRef.current)
    knownRef.current = new Set(rows.map((row) => row.key))
    refreshDrag()
  }, [rows])

  const focusComposer = () => {
    // On a phone, the focus would open the keyboard again.
    if (!isTouchOnlyDevice())
      composerPanelRef.current?.focusPrompt({ preventScroll: true })
  }

  const move = (key: string, place: { lane: QueueLane; index: number }) => {
    const count =
      laneRows(rows, place.lane).filter((row) => row.key !== key).length + 1
    flushSync(() => {
      void queue.place(key, place.lane, place.index)
      setSaid(
        `Moved to ${laneTitle(place.lane)}, ${place.index + 1} of ${count}`
      )
    })
  }

  const step = (key: string, direction: -1 | 1) => {
    const place = queueStep(rows, key, direction)
    if (!place) return
    animateQueueRows(listRef.current, () => {
      move(key, place)
      scroll.settle()
      const row = rowElement(key)
      if (!row) return
      // The page can take the focus from a row that moves.
      row
        .querySelector<HTMLElement>("[data-queue-grip]")
        ?.focus({ preventScroll: true })
      scroll.reveal(row)
    })
  }

  const remove = (key: string, byKeyboard: boolean) => {
    const index = rows.findIndex((row) => row.key === key)
    const neighbor = rows[index + 1] ?? rows[index - 1]
    animateQueueRows(listRef.current, () => {
      flushSync(() => {
        void queue.remove(key)
        setSaid("Removed from the queue")
      })
      scroll.settle()
    })
    if (!byKeyboard) return
    const next = rowElement(neighbor?.key)?.querySelector<HTMLElement>(
      "[data-queue-remove]"
    )
    if (next) next.focus({ preventScroll: true })
    else focusComposer()
  }

  const beginEdit = (key: string) => {
    if (!canChange) return false
    if (editKey) {
      rowElement(editKey)
        ?.querySelector("textarea")
        ?.focus({ preventScroll: true })
      return true
    }
    let began = false
    flushSync(() => {
      began = queue.beginEdit(key)
    })
    if (!began) return false
    scroll.settle()
    const row = rowElement(key)
    if (row) scroll.reveal(row)
    scroll.hold(row)
    return true
  }

  const showEdit = () => {
    const row = rowElement(editKey)
    const viewport = row?.closest("[data-conversation-viewport]")
    // The field of a very long message scrolls to its cursor by itself.
    if (row && viewport && row.offsetHeight < viewport.clientHeight)
      scroll.reveal(row)
  }

  const endEdit = (save: boolean) => {
    flushSync(() => (save ? queue.saveEdit() : queue.cancelEdit()))
    scroll.settle()
    focusComposer()
  }

  React.useImperativeHandle(ref, () => ({
    beginEditing: () => {
      const last =
        editKey ??
        mostRecentQueueKey(rows.filter((row) => !row.leftAt && !isNotice(row)))
      return last ? beginEdit(last) : false
    },
    runEmptyEnter: () => {
      if (!canChange || editKey || rows.length === 0) return false
      const { canStartPendingQueue, isStreaming } = composerStore.state
      if (paused || canStartPendingQueue) {
        void queue.start()
        return true
      }
      if (!isStreaming) return false
      const oldest = laneRows(rows, "followUp")[0]
      if (!oldest) return false
      step(oldest.key, -1)
      focusComposer()
      return true
    },
  }))

  if (rows.length === 0) return null

  const firstLane = rows[0]!.lane
  return (
    <div
      ref={listRef}
      role="group"
      aria-label="Queued messages"
      data-sorting={sorting || undefined}
      className={cn("group/queue flex flex-col", className)}
      onPointerDown={canChange ? drag.onPointerDown : undefined}
    >
      {LANES.map(({ lane, title }) => {
        const messages = laneRows(rows, lane)
        const steers = laneRows(rows, "steer")
        // Without messages, the line is only there to drop one below it.
        if (messages.length === 0 && !sorting) return null
        return (
          <React.Fragment key={lane}>
            <QueueLine
              lane={lane}
              title={title}
              className={
                lane === "steer" || (firstLane === lane && !sorting)
                  ? undefined
                  : spaceBetween(steers.at(-1), undefined)
              }
              onResume={
                paused && canChange && lane === firstLane
                  ? () => void queue.start()
                  : undefined
              }
              paused={paused && lane === firstLane}
            />
            {messages.map((row, index) => (
              <QueuedMessage
                key={row.key}
                className={
                  index === 0 ? "mt-2" : spaceBetween(messages[index - 1], row)
                }
                canChange={canChange}
                editing={row.key === editKey}
                editable={editKey === undefined}
                queue={queue}
                row={row}
                onBeginEdit={beginEdit}
                onEditGrow={showEdit}
                onEndEdit={endEdit}
                onRemove={remove}
                onStep={step}
              />
            ))}
          </React.Fragment>
        )
      })}
      <span role="status" className="sr-only">
        {said}
      </span>
    </div>
  )
}

/**
 * The space above a message, or above a line. The buttons below the bubble of
 * the user are a space of their own. Notices in a row stay close together.
 */
function spaceBetween(above: QueueRow | undefined, row: QueueRow | undefined) {
  if (!above || !isNotice(above)) return "mt-1"
  return row && isNotice(row) ? "mt-1.5" : "mt-3"
}

/**
 * The line above the messages that wait the same way, in the color of the
 * messages of the user (user: gray was too subtle).
 */
function QueueLine({
  className,
  lane,
  onResume,
  paused,
  title,
}: {
  className?: string
  lane: QueueLane
  onResume?: () => void
  paused: boolean
  title: string
}) {
  return (
    <div
      data-queue-line={lane}
      data-queue-slot={lane}
      className={cn(
        "flex h-6 items-center gap-3 text-xs font-bold text-primary before:h-px before:flex-1 before:bg-primary after:h-px after:flex-1 after:bg-primary",
        className
      )}
    >
      <span className="flex items-center gap-2">
        <span className="flex items-center gap-1.5">
          {/* The icon of the button that puts a message there. */}
          {lane === "steer" ? (
            <ListStartIcon aria-hidden="true" className="size-4" />
          ) : (
            <ListEndIcon aria-hidden="true" className="size-4" />
          )}
          {title}
          {paused ? " · Paused" : null}
        </span>
        {onResume ? (
          <Button
            size="xs"
            variant="outline"
            className="pointer-coarse:h-9 pointer-coarse:px-3"
            onMouseDown={(event) => event.preventDefault()}
            onClick={onResume}
          >
            <PlayIcon />
            Resume
          </Button>
        ) : null}
      </span>
    </div>
  )
}

const QueuedMessage = React.memo(function QueuedMessage({
  canChange,
  className,
  editable,
  editing,
  onBeginEdit,
  onEditGrow,
  onEndEdit,
  onRemove,
  onStep,
  queue,
  row,
}: {
  canChange: boolean
  className: string
  /** No other message is edited. */
  editable: boolean
  editing: boolean
  onBeginEdit: (key: string) => boolean
  onEditGrow: () => void
  onEndEdit: (save: boolean) => void
  onRemove: (key: string, byKeyboard: boolean) => void
  onStep: (key: string, direction: -1 | 1) => void
  queue: ConversationQueueState
  row: QueueRow
}) {
  const notice = isNotice(row)
  const item = {
    kind: "user" as const,
    itemKey: row.key,
    text: row.text,
    images: row.images.map((image) => ({
      mimeType: image.mimeType,
      url: image.previewUrl,
    })),
  }
  const actions = canChange ? (
    <QueuedMessageActions
      editable={editable}
      notice={notice}
      onEdit={notice ? undefined : () => void onBeginEdit(row.key)}
      onRemove={(byKeyboard) => onRemove(row.key, byKeyboard)}
      onStep={(direction) => onStep(row.key, direction)}
    />
  ) : (
    // The same height as with the buttons.
    <MessageFooter className="-mt-0.5 h-6" />
  )

  return (
    <div
      data-queue-row={row.key}
      data-queue-slot={row.key}
      data-queue-fixed={editing || undefined}
      className={cn("group/queued relative min-w-0", className)}
    >
      {editing ? (
        <QueuedMessageEdit
          item={item}
          queue={queue}
          row={row}
          onEnd={onEndEdit}
          onGrow={onEditGrow}
        />
      ) : (
        <UserMessageCard waiting item={item} actions={actions} />
      )}
    </div>
  )
})

/**
 * The buttons of a waiting message. With a mouse they show on hover and on
 * focus, and keep their space, so nothing moves. The mouse drags the message
 * itself, so there the grip shows only for the keyboard. On a touch screen
 * all of them show.
 */
function QueuedMessageActions({
  editable,
  notice,
  onEdit,
  onRemove,
  onStep,
}: {
  editable: boolean
  notice: boolean
  onEdit?: () => void
  onRemove: (byKeyboard: boolean) => void
  onStep: (direction: -1 | 1) => void
}) {
  // The touch target is higher than the line of the buttons.
  const size = "pointer-coarse:size-9 pointer-coarse:[&_svg]:size-4"
  return (
    <MessageFooter
      className={cn(
        "gap-1 px-0 transition-opacity duration-150 group-data-sorting/queue:opacity-0! pointer-coarse:gap-0 pointer-fine:opacity-0 pointer-fine:group-hover/queued:opacity-100 pointer-fine:focus-within:opacity-100",
        notice
          ? // On a phone the buttons use the margin of the page, so that more
            // of the title shows.
            "h-[34px] max-w-none shrink-0 pointer-coarse:-mr-6 pointer-coarse:ml-auto"
          : "-mt-0.5 mr-7 h-6"
      )}
    >
      <Button
        data-queue-grip=""
        variant="ghost"
        size="icon-xs"
        className={cn(
          "cursor-grab touch-none text-muted-foreground pointer-fine:not-focus-visible:sr-only",
          size
        )}
        aria-label="Move: drag, or press the up or down arrow key"
        onKeyDown={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey) return
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return
          event.preventDefault()
          event.stopPropagation()
          onStep(event.key === "ArrowUp" ? -1 : 1)
        }}
      >
        <GripVerticalIcon />
      </Button>
      {onEdit ? (
        <TitleTooltip title="Edit" kbd={formatShortcutLabel(EDIT_SHORTCUT)}>
          <Button
            variant="ghost"
            size="icon-xs"
            className={cn("text-muted-foreground", size)}
            aria-label="Edit queued message"
            disabled={!editable}
            onClick={onEdit}
          >
            <PencilIcon />
          </Button>
        </TitleTooltip>
      ) : null}
      <TitleTooltip title="Remove from queue">
        <Button
          data-queue-remove=""
          variant="ghost"
          size="icon-xs"
          className={cn("text-muted-foreground", size)}
          aria-label="Remove from queue"
          // A click of the keyboard has no `detail`.
          onClick={(event) => onRemove(event.detail === 0)}
        >
          <Trash2Icon />
        </Button>
      </TitleTooltip>
    </MessageFooter>
  )
}
