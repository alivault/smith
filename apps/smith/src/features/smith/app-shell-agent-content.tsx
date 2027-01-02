import * as React from "react"
import { createPortal } from "react-dom"

import type { HistoryLoadKind } from "@/features/smith/conversation-history-window"
import { formatFolderName } from "@/features/smith/app-shell-common"
import { ShownProjectContext } from "@/features/smith/shown-project"
import { ProjectStart } from "@/features/smith/project-start"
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
import { useSidebarSlot } from "@/features/smith/sidebar-slots"
import { ToolRenderContext } from "@/features/smith/tool-renderers/registry"
import {
  useShownWaiting,
  WaitingButton,
} from "@/features/smith/agent/waiting-button"
import { WaitingCardChip } from "@/features/smith/agent/waiting-cards"
import {
  SubagentsButton,
  useHasSubagents,
} from "@/features/smith/plugins/subagents"
import { useMachineId } from "@/lib/smith/machine-context"
import { overviewComposer } from "@/lib/smith/overview-composer"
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
  isStartView: boolean
  newAgentProjectOptions: string[]
  onCancelCompaction: () => void
  onCreateAgent: (cwdOverride?: string) => void
  onLoadHistory: (kind: HistoryLoadKind) => Promise<boolean>
  onUnloadHistory: (start: ConversationItem) => void
  onPrefetchHistoryHead: () => void
  onOpenAddProjectDialog: () => void
  agentStore: SmithStore<AgentState>
  store: SmithStore<AppShellComposerSnapshot>
  viewerContextId: string
  workingStateStore: SmithStore<AppShellWorkingState | null>
}

const CHIP_SPACE_PX = 32

function useChipSpace(
  rootRef: React.RefObject<HTMLElement | null>,
  hasChip: boolean
) {
  React.useLayoutEffect(() => {
    if (!hasChip) return
    const viewport = rootRef.current?.querySelector<HTMLElement>(
      "[data-conversation-viewport]"
    )
    if (!viewport) return
    const end = viewport.scrollHeight - viewport.clientHeight
    if (end - viewport.scrollTop <= CHIP_SPACE_PX + 8) viewport.scrollTop = end
  }, [rootRef, hasChip])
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
  isStartView,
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
  const hasSubagents = useHasSubagents(viewerContextId, shownAgentId)
  const waiting = useShownWaiting(viewerContextId, shownAgentId)
  const hasChip = hasSubagents || Boolean(waiting)
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  useChipSpace(rootRef, hasChip)
  const editAgentId = toolRenderContext.agentId
  const userMessageActions: UserMessageActions = {
    editDisabled: agentState.streaming,
    editUserMessage: editAgentId
      ? (entryId, source) => actionsRef.current.editUserMessage(entryId, source)
      : undefined,
  }
  const fileDrop = useConversationFileDrop(composerPanelRef)
  const queueRef = React.useRef<ConversationQueueHandle | null>(null)
  const overviewSlot = useSidebarSlot("overview-composer", useMachineId())
  const { isMain, project: shownProject } = React.use(ShownProjectContext)
  const agentName = useSelector(agentStore, (state) => state.agentName?.trim())
  const mainPlaceholder = isMain
    ? `Tell ${agentName || formatFolderName(shownProject)} what you want…`
    : undefined
  const showNewAgentComposer =
    agentState.draft && !hasMessages && !isAgentViewLoading

  if (showNewAgentComposer && isStartView) {
    const project = agentState.cwd?.trim() ?? ""
    return (
      <div
        {...fileDrop.handlers}
        className="relative flex min-h-0 flex-1 flex-col overflow-auto px-4 pt-6 pb-[max(1.5rem,var(--safe-bottom))]"
      >
        <ProjectStart
          project={project}
          onSuggest={(text) => {
            actionsRef.current.addToComposer(text, [])
            composerPanelRef.current?.focusPrompt({ preventScroll: true })
          }}
          onStartOther={() => onCreateAgent(project)}
        >
          <AppShellComposerController
            actionsRef={actionsRef}
            composerPanelRef={composerPanelRef}
            contextUsageStore={contextUsageStore}
            displaySettingsStore={displaySettingsStore}
            fileInputRef={fileInputRef}
            agentStore={agentStore}
            store={store}
            isFlush
            placeholder="What should we do first?"
          />
        </ProjectStart>
        {fileDrop.overlay}
      </div>
    )
  }

  if (showNewAgentComposer) {
    const project = agentState.cwd?.trim() || defaultNewAgentProject.trim()
    const composer = (
      <AppShellComposerController
        actionsRef={actionsRef}
        composerPanelRef={composerPanelRef}
        contextUsageStore={contextUsageStore}
        displaySettingsStore={displaySettingsStore}
        fileInputRef={fileInputRef}
        agentStore={agentStore}
        store={store}
        isInCard={Boolean(overviewSlot)}
        topContent={
          <div className={cn(overviewSlot && "pr-9")}>
            <NewAgentComposerSelectors
              cwd={agentState.cwd}
              defaultNewAgentProject={defaultNewAgentProject}
              projectOptions={newAgentProjectOptions}
              onCreateAgent={onCreateAgent}
              onMoveDraftToMachine={(targetMachine, project) =>
                actionsRef.current.moveDraftToMachine(targetMachine, project)
              }
              onOpenAddProjectDialog={onOpenAddProjectDialog}
              showsProjectIcon={Boolean(overviewSlot)}
              viewerContextId={viewerContextId}
            />
          </div>
        }
      />
    )
    if (overviewSlot)
      return createPortal(
        <div {...fileDrop.handlers} className="relative">
          <OverviewComposerStart
            composerPanelRef={composerPanelRef}
            project={project}
          />
          {composer}
          {fileDrop.overlay}
        </div>,
        overviewSlot
      )
    return (
      <div
        {...fileDrop.handlers}
        className="relative grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] justify-items-center overflow-auto px-4 pt-4 pb-[max(0.375rem,var(--safe-bottom))]"
      >
        <NewAgentGreeting project={project} />
        {composer}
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
        hasChip && "[--conversation-bottom:48px]"
      )}
      ref={rootRef}
    >
      <ToolRenderContext.Provider value={toolRenderContext}>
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
          <div className="pointer-events-none relative z-10 h-0 shrink-0">
            <div
              className={cn(
                "absolute bottom-2 flex gap-2 *:pointer-events-auto",
                hasChip
                  ? "right-16 left-[max(1rem,calc(50%-40ch))] flex-wrap-reverse"
                  : "inset-x-16 justify-center"
              )}
            >
              {hasChip ? (
                <div className="flex max-w-full min-w-0 gap-2">
                  {hasSubagents ? (
                    <SubagentsButton
                      key={toolRenderContext.agentId}
                      agentId={toolRenderContext.agentId}
                      viewerContextId={viewerContextId}
                    />
                  ) : null}
                  {waiting ? <WaitingButton waiting={waiting} /> : null}
                </div>
              ) : null}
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
          placeholder={mainPlaceholder}
        />
      </ToolRenderContext.Provider>
      {fileDrop.overlay}
    </div>
  )
}

function OverviewComposerStart({
  composerPanelRef,
  project,
}: {
  composerPanelRef: React.RefObject<ComposerPanelHandle | null>
  project: string
}) {
  React.useEffect(() => {
    composerPanelRef.current?.focusPrompt({ preventScroll: true })
    const field = document.activeElement
    if (field instanceof HTMLTextAreaElement)
      field.setSelectionRange(field.value.length, field.value.length)
  }, [composerPanelRef])
  React.useEffect(() => overviewComposer.setProject(project), [project])
  return null
}

function useConversationFileDrop(
  composerPanelRef: React.RefObject<ComposerPanelHandle | null>
) {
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
