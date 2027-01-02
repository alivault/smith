import * as React from "react"
import { flushSync } from "react-dom"
import {
  GripVerticalIcon,
  ListEndIcon,
  ListStartIcon,
  PencilIcon,
  PlayIcon,
  ReplyIcon,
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
import {
  dropChatAnswer,
  showChatAnswer,
} from "@/features/smith/agent/chat-answer"
import { useOpenQuestion } from "@/features/smith/agent/open-question"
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
  beginEditing: () => boolean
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
  deliveredKeys: Set<string>
  itemsStore: ConversationItemsStore
  ref?: React.Ref<ConversationQueueHandle>
}

export function ConversationQueue(props: ConversationQueueProps) {
  const agentId = useSelector(
    props.agentStore,
    (agentState) => agentState.agentId
  )
  return (
    <MessageScrollerTail>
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
  return key === undefined ? sent.toReversed() : []
}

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
    answer: (target, pendingId, questionId) =>
      actionsRef.current.answerWithPending(target, pendingId, questionId),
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
  const held = rows.some((row) => isHeldPendingId(row.pendingId))
  const [pausedBefore, setPausedBefore] = React.useState(held)
  if (!holding && pausedBefore !== held) setPausedBefore(held)
  const paused = holding ? pausedBefore : held
  const question = useOpenQuestion()
  const answerable =
    canChange && !holding && question
      ? rows.filter((row) => !isNotice(row) && !row.leftAt)
      : []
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

  const answer = (key: string) => {
    const row = rows.find((entry) => entry.key === key)
    if (!question || !row) return
    animateQueueRows(listRef.current, () => {
      flushSync(() => {
        showChatAnswer(question.cardKey, row.text)
        void queue.answer(key, question.id).then((answered) => {
          if (answered) return
          dropChatAnswer(question.cardKey)
          setSaid("The message is still in the queue")
        })
        setSaid("Sent as the answer")
      })
      scroll.settle()
    })
    focusComposer()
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
      const firstAnswer = answerable[0]
      if (firstAnswer) {
        answer(firstAnswer.key)
        return true
      }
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
                answers={
                  row === answerable[0]
                    ? "first"
                    : answerable.includes(row)
                      ? "hover"
                      : undefined
                }
                canChange={canChange}
                editing={row.key === editKey}
                editable={editKey === undefined}
                queue={queue}
                row={row}
                onAnswer={answer}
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

function spaceBetween(above: QueueRow | undefined, row: QueueRow | undefined) {
  if (!above || !isNotice(above)) return "mt-1"
  return row && isNotice(row) ? "mt-1.5" : "mt-3"
}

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
  answers,
  canChange,
  className,
  editable,
  editing,
  onAnswer,
  onBeginEdit,
  onEditGrow,
  onEndEdit,
  onRemove,
  onStep,
  queue,
  row,
}: {
  answers: "first" | "hover" | undefined
  canChange: boolean
  className: string
  editable: boolean
  editing: boolean
  onAnswer: (key: string) => void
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
      answers={answers}
      editable={editable}
      notice={notice}
      onAnswer={() => onAnswer(row.key)}
      onEdit={notice ? undefined : () => void onBeginEdit(row.key)}
      onRemove={(byKeyboard) => onRemove(row.key, byKeyboard)}
      onStep={(direction) => onStep(row.key, direction)}
    />
  ) : (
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

function QueuedMessageActions({
  answers,
  editable,
  notice,
  onAnswer,
  onEdit,
  onRemove,
  onStep,
}: {
  answers: "first" | "hover" | undefined
  editable: boolean
  notice: boolean
  onAnswer: () => void
  onEdit?: () => void
  onRemove: (byKeyboard: boolean) => void
  onStep: (direction: -1 | 1) => void
}) {
  const size = "pointer-coarse:size-9 pointer-coarse:[&_svg]:size-4"
  const underPointer =
    "transition-opacity duration-150 pointer-fine:opacity-0 pointer-fine:group-focus-within/queued:opacity-100 pointer-fine:group-hover/queued:opacity-100"
  return (
    <MessageFooter
      className={cn(
        "gap-1 px-0 group-data-sorting/queue:opacity-0! pointer-coarse:gap-0",
        notice
          ? "h-[34px] max-w-none shrink-0 pointer-coarse:-mr-6 pointer-coarse:ml-auto"
          : "-mt-0.5 mr-7 h-6"
      )}
    >
      <Button
        data-queue-grip=""
        variant="ghost"
        size="icon-xs"
        className={cn(
          "cursor-grab touch-none text-muted-foreground pointer-fine:not-focus-visible:sr-only",
          underPointer,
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
            className={cn("text-muted-foreground", underPointer, size)}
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
          className={cn("text-muted-foreground", underPointer, size)}
          aria-label="Remove from queue"
          onClick={(event) => onRemove(event.detail === 0)}
        >
          <Trash2Icon />
        </Button>
      </TitleTooltip>
      {answers ? (
        <TitleTooltip
          title="Send as the answer to the question"
          kbd={answers === "first" ? formatShortcutLabel("Enter") : undefined}
        >
          <Button
            data-queue-answer={answers}
            variant="ghost"
            size="xs"
            className={cn(
              "text-primary hover:text-primary pointer-coarse:h-9 pointer-coarse:px-3 pointer-coarse:text-sm",
              answers === "hover" && underPointer
            )}
            onMouseDown={(event) => event.preventDefault()}
            onClick={onAnswer}
          >
            <ReplyIcon />
            Answer
          </Button>
        </TitleTooltip>
      ) : null}
    </MessageFooter>
  )
}
