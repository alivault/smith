import * as React from "react"

import type { HistoryLoadKind } from "@/features/smith/conversation-history-window"
import { NewAgentGreeting } from "@/features/smith/new-agent-greeting"
import {
  AppShellComposerController,
  NewAgentComposerSelectors,
} from "@/features/smith/app-shell-composer-controller"
import type {
  AppShellComposerActions,
  AppShellComposerSnapshot,
} from "@/features/smith/app-shell-composer-state"
import {
  AppShellAgentConversation,
  type AppShellConversationFrameHandle,
} from "@/features/smith/app-shell-conversation"
import {
  useConversationHasMessages,
  type ConversationItemsStore,
} from "@/features/smith/app-shell-conversation-store"
import type { AppShellDisplaySettingsState } from "@/features/smith/app-shell-types"
import type { AppShellWorkingState } from "@/features/smith/app-shell-working-state"
import type { ComposerPanelHandle } from "@/features/smith/composer-panel"
import type { ConversationQueueHandle } from "@/features/smith/conversation-queue"
import type { ComposerContextUsageStore } from "@/features/smith/context-usage"
import { shallowRecordEqual } from "@/features/smith/app-shell-common"
import {
  useSelector,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import type { AgentState, ConversationItem } from "@/lib/smith"
import {
  getDataTransferFiles,
  hasDraggedFiles,
} from "@/features/smith/app-shell-utils"
import {
  UserMessageActionsContext,
  type UserMessageActions,
} from "@/features/smith/conversation-view"
import { ToolRenderContext } from "@/features/smith/tool-renderers/registry"
import { WaitingCardChip } from "@/features/smith/agent/waiting-cards"
import {
  SubagentsButton,
  useHasSubagents,
} from "@/features/smith/plugins/subagents"
import { useSidebar } from "@/components/ui/sidebar"
import { cn } from "@/lib/utils"

export type AppShellAgentContentProps = {
  actionsRef: React.RefObject<AppShellComposerActions>
  awaitingFirstTurn: boolean
  composerPanelRef: React.RefObject<ComposerPanelHandle | null>
  contextUsageStore: ComposerContextUsageStore
  conversationFrameRef: React.RefObject<AppShellConversationFrameHandle | null>
  conversationItemsStore: ConversationItemsStore
  defaultNewAgentProject: string
  displaySettingsStore: SmithStore<AppShellDisplaySettingsState>
  fileInputRef: React.RefObject<HTMLInputElement | null>
  historyLoad: HistoryLoadKind | null
  isAgentViewLoading: boolean
  isSubmitting: boolean
  newAgentProjectOptions: string[]
  onCancelCompaction: () => void
  onCreateAgent: (cwdOverride?: string) => void
  onLoadHistory: (kind: HistoryLoadKind) => Promise<boolean>
  onUnloadHistory: (start: ConversationItem) => void
  /** Load the first page before a jump to the first message needs it. */
  onPrefetchHistoryHead: () => void
  onOpenAddProjectDialog: () => void
  agentStore: SmithStore<AgentState>
  store: SmithStore<AppShellComposerSnapshot>
  viewerContextId: string
  workingStateStore: SmithStore<AppShellWorkingState | null>
}

/** 44 px with the chip, 16 px without it (`--conversation-top`). */
const CHIP_SPACE_PX = 28

/**
 * Leaves space at the top of the conversation for the chip. When the chip
 * comes or goes, the shown text stays in place: browsers do not correct the
 * scroll position for a change of padding.
 */
function useChipSpace(
  rootRef: React.RefObject<HTMLElement | null>,
  agentId: string | undefined,
  hasChip: boolean
) {
  const shownRef = React.useRef({ agentId, hasChip })
  React.useLayoutEffect(() => {
    const before = shownRef.current
    shownRef.current = { agentId, hasChip }
    if (before.agentId !== agentId || before.hasChip === hasChip) return
    const viewport = rootRef.current?.querySelector<HTMLElement>(
      "[data-conversation-viewport]"
    )
    if (viewport && viewport.scrollTop > 0)
      viewport.scrollTop += hasChip ? CHIP_SPACE_PX : -CHIP_SPACE_PX
  }, [rootRef, agentId, hasChip])
}

export function AppShellAgentContent({
  actionsRef,
  awaitingFirstTurn,
  composerPanelRef,
  contextUsageStore,
  conversationFrameRef,
  conversationItemsStore,
  defaultNewAgentProject,
  displaySettingsStore,
  fileInputRef,
  historyLoad,
  isAgentViewLoading,
  isSubmitting,
  newAgentProjectOptions,
  onCancelCompaction,
  onCreateAgent,
  onLoadHistory,
  onUnloadHistory,
  onPrefetchHistoryHead,
  onOpenAddProjectDialog,
  agentStore,
  store,
  viewerContextId,
  workingStateStore,
}: AppShellAgentContentProps) {
  const agentState = useSelector(
    agentStore,
    (currentAgentState) => ({
      cwd: currentAgentState.cwd,
      draft: currentAgentState.draft,
      agentId: currentAgentState.agentId,
      streaming: currentAgentState.streaming,
    }),
    { compare: shallowRecordEqual }
  )
  const hasMessages = useConversationHasMessages(conversationItemsStore)
  const shownAgentId = agentState.draft ? undefined : agentState.agentId
  const toolRenderContext = {
    viewerContextId,
    agentId: shownAgentId,
    cwd: agentState.cwd,
  }
  // On the desktop, the header has the button.
  const { isMobile } = useSidebar()
  const hasChip = useHasSubagents(viewerContextId, shownAgentId) && isMobile
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  useChipSpace(rootRef, shownAgentId, hasChip)
  const editAgentId = toolRenderContext.agentId
  const userMessageActions: UserMessageActions = {
    editDisabled: agentState.streaming,
    editUserMessage: editAgentId
      ? (entryId, source) => actionsRef.current.editUserMessage(entryId, source)
      : undefined,
  }
  const fileDrop = useConversationFileDrop(composerPanelRef)
  const queueRef = React.useRef<ConversationQueueHandle | null>(null)
  const showNewAgentComposer =
    agentState.draft && !hasMessages && !isAgentViewLoading

  if (showNewAgentComposer) {
    return (
      <div
        {...fileDrop.handlers}
        // The composer is where it stays after the first message.
        className="relative grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] justify-items-center overflow-auto px-4 pt-4 pb-[max(0.375rem,var(--safe-bottom))]"
      >
        <NewAgentGreeting
          project={agentState.cwd?.trim() || defaultNewAgentProject.trim()}
        />
        <AppShellComposerController
          actionsRef={actionsRef}
          composerPanelRef={composerPanelRef}
          contextUsageStore={contextUsageStore}
          displaySettingsStore={displaySettingsStore}
          fileInputRef={fileInputRef}
          agentStore={agentStore}
          store={store}
          topContent={
            <NewAgentComposerSelectors
              cwd={agentState.cwd}
              defaultNewAgentProject={defaultNewAgentProject}
              projectOptions={newAgentProjectOptions}
              onCreateAgent={onCreateAgent}
              onMoveDraftToMachine={(targetMachine, project) =>
                actionsRef.current.moveDraftToMachine(targetMachine, project)
              }
              onOpenAddProjectDialog={onOpenAddProjectDialog}
              viewerContextId={viewerContextId}
            />
          }
        />
        {fileDrop.overlay}
      </div>
    )
  }

  return (
    <div
      {...fileDrop.handlers}
      data-smith-agent-content="true"
      className={cn(
        "relative flex min-h-0 flex-1 flex-col",
        // Keeps the start of a message clear of the chip.
        hasChip && "[--conversation-top:44px]"
      )}
      ref={rootRef}
    >
      <ToolRenderContext.Provider value={toolRenderContext}>
        {hasChip && toolRenderContext.agentId ? (
          <div className="pointer-events-none absolute inset-x-16 top-2 z-10 flex justify-center *:pointer-events-auto">
            <SubagentsButton
              variant="chip"
              // An open popup closes when another agent shows.
              key={toolRenderContext.agentId}
              agentId={toolRenderContext.agentId}
              viewerContextId={viewerContextId}
            />
          </div>
        ) : null}
        <UserMessageActionsContext.Provider value={userMessageActions}>
          <AppShellAgentConversation
            actionsRef={actionsRef}
            composerPanelRef={composerPanelRef}
            composerStore={store}
            queueRef={queueRef}
            awaitingFirstTurn={awaitingFirstTurn}
            conversationFrameRef={conversationFrameRef}
            conversationItemsStore={conversationItemsStore}
            displaySettingsStore={displaySettingsStore}
            historyLoad={historyLoad}
            isAgentViewLoading={isAgentViewLoading}
            isSubmitting={isSubmitting}
            onCancelCompaction={onCancelCompaction}
            onLoadHistory={onLoadHistory}
            onUnloadHistory={onUnloadHistory}
            onPrefetchHistoryHead={onPrefetchHistoryHead}
            agentStore={agentStore}
            workingStateStore={workingStateStore}
          />
        </UserMessageActionsContext.Provider>

        {toolRenderContext.agentId ? (
          // It floats over the end of the messages and takes no space, left of
          // the jump buttons.
          <div className="pointer-events-none relative z-10 h-0 shrink-0">
            <div className="absolute inset-x-16 bottom-2 flex justify-center *:pointer-events-auto">
              <WaitingCardChip
                agentId={toolRenderContext.agentId}
                viewerContextId={viewerContextId}
              />
            </div>
          </div>
        ) : null}

        <AppShellComposerController
          actionsRef={actionsRef}
          composerPanelRef={composerPanelRef}
          contextUsageStore={contextUsageStore}
          displaySettingsStore={displaySettingsStore}
          fileInputRef={fileInputRef}
          agentStore={agentStore}
          queueRef={queueRef}
          store={store}
        />
      </ToolRenderContext.Provider>
      {fileDrop.overlay}
    </div>
  )
}

/**
 * Files dropped anywhere on the conversation go to the composer. The
 * composer's own drop target handles a drop on it first.
 */
function useConversationFileDrop(
  composerPanelRef: React.RefObject<ComposerPanelHandle | null>
) {
  // Counts nested dragenter and dragleave events, so the overlay does not
  // flicker when the pointer moves over child elements.
  const depthRef = React.useRef(0)
  const [dragging, setDragging] = React.useState(false)
  const reset = () => {
    depthRef.current = 0
    setDragging(false)
  }
  const handlers = {
    onDragEnter: (event: React.DragEvent<HTMLDivElement>) => {
      if (!hasDraggedFiles(event.dataTransfer)) return
      event.preventDefault()
      depthRef.current += 1
      setDragging(true)
    },
    onDragOver: (event: React.DragEvent<HTMLDivElement>) => {
      if (!hasDraggedFiles(event.dataTransfer)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = "copy"
    },
    onDragLeave: () => {
      if (depthRef.current === 0) return
      depthRef.current -= 1
      if (depthRef.current === 0) setDragging(false)
    },
    onDrop: (event: React.DragEvent<HTMLDivElement>) => {
      reset()
      if (event.defaultPrevented) return
      const files = getDataTransferFiles(event.dataTransfer)
      if (files.length === 0) return
      event.preventDefault()
      composerPanelRef.current?.attachFiles(files)
    },
  }
  const overlay = dragging ? (
    <div className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-2xl border-2 border-dashed border-primary/60 bg-background/60 text-sm font-medium text-foreground backdrop-blur-[1px]">
      Drop files to attach them
    </div>
  ) : null
  return { handlers, overlay }
}
