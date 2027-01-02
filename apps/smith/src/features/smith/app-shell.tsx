import * as React from "react"
import { getOpenAgentFiles } from "@/features/smith/agent-file-settings"
import {
  emitSmithEvent,
  hasPendingJobTerminal,
  openJobTerminal,
  useSmithEvent,
} from "@/features/smith/agent/events"
import {
  GIT_FEATURE,
  GIT_FEATURE_MARKER,
  NoProjectContext,
  useMachineFeature,
  useMachineFeatureCheck,
  useOffersMainAgent,
  useOffersNoProject,
} from "@/features/smith/machine-store"
import {
  GIT_CHANGES_TAB,
  GIT_COMMIT_DIFF_KIND,
  GIT_HISTORY_TAB,
} from "@/features/smith/plugins/git-tabs"
import type { GhRepo } from "@/lib/smith/api"
import { externalPluginIdOf } from "@/features/smith/plugins/external-plugins"
import { externalPluginTabs } from "@/features/smith/plugins/external-tab"
import { readTabPlugins } from "@/features/smith/plugins/plugins-query"
import { rightSidebarPluginTabs } from "@/features/smith/plugins/registry"
import {
  addableSidebarTabs,
  availableSidebarTabs,
  isPluginTabOffered,
} from "@/features/smith/right-sidebar-tabs"
import { startSidebarSync } from "@/features/smith/sidebar-sync"
import {
  onMachineAction,
  openMachine,
  queueMachineAction,
  takeMachineActions,
  type MachineAction,
  type WindowView,
} from "@/lib/smith/machine"
import { overviewComposer } from "@/lib/smith/overview-composer"
import {
  ShownProjectContext,
  type ShownProject,
} from "@/features/smith/shown-project"
import {
  mainAgentOf,
  projectOfAgentId,
  useShownProject,
} from "@/features/smith/sidebar"
import { Throttler } from "@tanstack/pacer"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "@/lib/smith/toast"

import { SidebarInset, useSidebar } from "@/components/ui/sidebar"
import { AppShellFloatingControllers } from "@/features/smith/app-shell-floating-controllers"
import { AppShellTabsController } from "@/features/smith/app-shell-desktop-layout"
import {
  AppShellAgentHeader,
  NewAgentButton,
  type AppShellAgentHeaderActions,
} from "@/features/smith/app-shell-agent-header"
import type { SearchHit } from "@/features/smith/conversation-search"
import { AppShellSidebarController } from "@/features/smith/app-shell-sidebar-controller"
import { AppShellWindowEffectsHost } from "@/features/smith/app-shell-window-effects"
import { setBrowserMode } from "@/features/smith/agent/browser-preview"
import { requestFileReveal } from "@/features/smith/file-reveal"
import { requestDiffCommentReveal } from "@/features/smith/line-comment-reveal"
import {
  isMovedFile,
  movedTabPath,
} from "@/features/smith/file-tree-menu-model"
import { chooseChangesScope } from "@/features/smith/changes-scope"
import { useRememberedPhoneSidebar } from "@/features/smith/phone-file-tabs-memory"
import { formatFileReference } from "@/lib/smith/file-references"
import { fileTabPath } from "@/lib/smith/file-paths"
import type { AppShellAddProjectDialogHandle } from "@/features/smith/app-shell-add-project-dialog"
import type { AppShellAuthDialogHandle } from "@/features/smith/app-shell-auth-dialog"
import type {
  AppCommand,
  AppShellCommandPaletteHandle,
} from "@/features/smith/app-shell-command-palette"
import type { AppShellAgentsDialogHandle } from "@/features/smith/app-shell-agents-dialog"
import type { AppShellSettingsDialogHandle } from "@/features/smith/app-shell-settings-dialog"
import type {
  DeleteOldProjectAgentsDialogHandle,
  DeleteAgentsDialogHandle,
  ForkAgentDialogHandle,
  RenameAgentDialogHandle,
} from "@/features/smith/app-shell-agent-dialogs"
import type { AppShellTreeDialogHandle } from "@/features/smith/app-shell-tree-dialog"
import {
  type ArchiveAgentsResult,
  workingAgents,
  workingAgentsMessage,
  workingSubagents,
} from "@/features/smith/archive-agents"
import type { AppShellUiRequestDialogHandle } from "@/features/smith/app-shell-ui-request-dialog"
import {
  formatFolderName,
  findSidebarAgentSelectionKey,
  getCurrentAgentTitleFromState,
  resolveNewAgentCwd,
  startProject,
  sameStringArray,
  agentNotificationKey,
  agentScrollKey,
  shallowRecordEqual,
  useLatestRef,
} from "@/features/smith/app-shell-common"
import {
  EMPTY_COMPOSER_LINE_COMMENTS,
  EMPTY_COMPOSER_IMAGES,
  EMPTY_COMPOSER_PENDING_MESSAGES,
  createInitialAppShellComposerSnapshot,
  createOptimisticDraftAgentState,
  createOptimisticPendingId,
  insertOptimisticUserItem,
  pendingDraftFollowUpId,
  removeOptimisticUserItem,
  sameAppShellComposerSnapshot,
  type AppShellComposerActions,
  type AppShellComposerSnapshot,
  type ComposerDiffLineComment,
  type ComposerLineComment,
  isComposerDiffLineComment,
  isComposerFileLineComment,
  type PendingComposerMessage,
  type UserConversationItem,
} from "@/features/smith/app-shell-composer-state"
import {
  FileLineCommentsProvider,
  type FileLineCommentsValue,
} from "@/features/smith/file-line-comments"
import { noteSentMessage } from "@/features/smith/message-glide"
import { SidebarStoreProvider } from "@/features/smith/sidebar-store-context"
import { ConversationItemsProvider } from "@/features/smith/agent/running-waits"
import {
  isHeldPendingId,
  type PendingQueueSaveRow,
} from "@/features/smith/pending-queue"
import {
  createConversationItemsStore,
  type ConversationItemsStore,
} from "@/features/smith/app-shell-conversation-store"
import type { AppShellConversationFrameHandle } from "@/features/smith/app-shell-conversation"
import {
  closeAllRightSidebarFiles,
  closeOtherRightSidebarFiles,
  closeRightSidebarFile,
  moveRightSidebarFiles,
  closeRightSidebarFilesToRight,
  createPhoneSidebarState,
  openRightSidebarFile,
  pinRightSidebarFile,
  selectRightSidebarVisibleFileTabs,
  setRightSidebarActiveTab,
  type PhoneSidebarState,
} from "@/features/smith/phone-sidebar-state"
import {
  closeTabs,
  createLayout,
  layoutFilePaths,
  moveFileTabs,
  layoutPanes,
  openDocumentTab,
  openTabWithRoom,
  panesByFocus,
  pinTab,
} from "@/features/smith/right-sidebar-layout"
import {
  changeLayout,
  createDesktopSidebarState,
  hideSidePanes,
  isFileOnScreen,
  isItemOnScreen,
  panesOnScreen,
  showPanes,
  showTab,
  showTerminalTab,
  toggleTerminalTab,
  type DesktopSidebarStore,
} from "@/features/smith/right-sidebar-layout-state"
import type { PaneAreaHandle } from "@/features/smith/pane-area"
import { useAgentSidebarLayout } from "@/features/smith/use-agent-sidebar-layout"
import {
  endProjectFileEdits,
  getDirtyProjectFilePaths,
  useDirtyProjectFilePaths,
} from "@/features/smith/project-file-edits"
import { normalizeCwd } from "@/features/smith/right-sidebar-shared"
import { msSincePageUse } from "@/features/smith/page-use"
import {
  findTab,
  tabNameOf,
  type TabsChange,
} from "@/features/smith/tabs-request"
import {
  filePathOfTabRowItem,
  fileTabRowItem,
  selectedTabRowItem,
  documentTabRowItem,
  sidebarDocumentId,
  selectTabRowItem,
  type TabRowItem,
  type TabRowActions,
} from "@/features/smith/tab-row"
import {
  createAppShellSidebarStore,
  mergeSidebarAgentStatusMap,
  bindOptimisticSidebarAgentEntries,
  bindOptimisticSidebarAgentEntryById,
  removeOptimisticSidebarAgentEntry,
  updateOptimisticSidebarAgentPreviewEntry,
  upsertOptimisticSidebarAgentEntry,
  useAppShellSidebarValue,
  type AppShellSidebarStore,
} from "@/features/smith/app-shell-sidebar-store"
import type {
  AppShellDisplaySettingsState,
  AppShellDraftFlowState,
  AppShellNotificationState,
  AppShellAgentWorkspaceHandle,
  AppShellUiState,
  CreateAgentOptions,
  SelectAgentNavigationOptions,
} from "@/features/smith/app-shell-types"
import {
  AWAITING_FIRST_RESPONSE_WORKING_LABEL,
  COMPACT_CANCELLED_LABEL,
  COMPACT_WORKING_LABEL,
  sameWorkingState,
  type AppShellWorkingState,
} from "@/features/smith/app-shell-working-state"
import {
  buildRequestUrl,
  fetchJson,
  isInlineImageFile,
  isLocalOnlyConversationItem,
  readFileAsPromptImage,
} from "@/features/smith/app-shell-utils"
import type { ComposerPanelHandle } from "@/features/smith/composer-panel"
import {
  parseComposerSkillMessage,
  serializeComposerDraft,
} from "@/features/smith/composer-utils"
import { showGitPushSuccessToast } from "@/features/smith/git-toast-utils"
import { useGitFetch } from "./use-git-fetch"
import { useGitPull } from "./use-git-pull"
import {
  appShortcut,
  expandPaneShortcut,
  formatShortcutLabel,
  closeTabShortcut,
  moveTabLeftShortcut,
  moveTabRightShortcut,
  nextTabShortcut,
  previousTabShortcut,
  sidePanesShortcut,
  pullShortcut,
  rightSidebarPaneShortcut,
  type RightSidebarShortcutPane,
} from "@/features/smith/keyboard-shortcuts"
import { smithQueryKeys } from "@/features/smith/query-keys"
import {
  isPluginRightSidebarTab,
  type GitCommitDialogControllerHandle,
  type GitRemoteAction,
  type RightSidebarTabValue,
  type OpenProjectFileOptions,
} from "@/features/smith/right-sidebar-types"
import {
  getDesktopNotificationPermission,
  requestDesktopNotificationPermission,
  type DesktopNotificationPermission,
} from "@/features/smith/agent-done-notifications"
import { primeSounds } from "@/features/smith/sounds"
import {
  promptSidebarPreview,
  useAppShellPromptMutations,
  type ProjectPathOptions,
} from "@/features/smith/use-app-shell-prompt-mutations"
import { useSmithTheme } from "@/features/smith/use-smith-theme"
import {
  applyProjectIndexRename,
  updateAgentsEventProjectIndexes,
  useAppShellAgentMutations,
} from "@/features/smith/use-app-shell-agent-mutations"
import { useAppShellAgentSync } from "@/features/smith/use-app-shell-agent-sync"
import {
  useAppShellShortcuts,
  type AppShellShortcutState,
} from "@/features/smith/use-app-shell-shortcuts"
import {
  applyStoreAction,
  batch,
  createSmithStore,
  setStoreField,
  setStoreState,
  useSelector,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import { openAddMachine } from "@/features/smith/machine-setup-dialog"
import { openInboxPalette } from "@/features/smith/inbox"
import { openMachinesPalette } from "@/features/smith/machines"
import {
  AUTO_SCROLL_ENABLED_STORAGE_KEY,
  CENTER_MESSAGES_STORAGE_KEY,
  DRAFT_PROJECT_STORAGE_KEY,
  HIDE_TOOL_BLOCKS_STORAGE_KEY,
  RECENT_PROJECTS_LIMIT,
  RECENT_PROJECTS_STORAGE_KEY,
  AGENT_DONE_DESKTOP_NOTIFICATIONS_ENABLED_STORAGE_KEY,
  AGENT_DONE_SOUND_ENABLED_STORAGE_KEY,
  SIDEBAR_PROJECTS_STORAGE_KEY,
  VIEWER_CONTEXT_STORAGE_KEY,
  createContextId,
  createInitialAgentState,
  getAgentTitle,
  normalizeStoredProjectList,
  promptDraftKey,
  readStoredAutoScrollEnabled,
  readStoredCenterMessages,
  readStoredDraftProject,
  readStoredHideToolBlocks,
  readStoredPinnedAgentKeys,
  readStoredRecentProjects,
  readStoredAgentDoneDesktopNotificationsEnabled,
  readStoredAgentDoneSoundEnabled,
  readStoredSidebarProjects,
  readStoredPromptDraft,
  rememberStoredPromptDraft,
  safeLocalStorageSetItem,
  machineLocalStorageSetItem,
  agentListEntryKey,
} from "@/lib/smith"
import type {
  ConversationItem,
  PromptImage,
  AgentState,
  StreamingBehavior,
  ThemeColorMode,
  ThemeFamily,
} from "@/lib/smith"
import type {
  ExtensionUiEvent,
  GitActionResponse,
  AgentDoneEvent,
  AgentListEntry,
  AgentHistoryResponse,
  AgentReadStateResponse,
  AgentStatusEvent,
} from "@/lib/smith/api"
import { useMachineId } from "@/lib/smith/machine-context"
import {
  appendHeadPage,
  firstHeadPageRequest,
  nextHeadPageRequest,
  olderTailPageRequest,
  prependTailPage,
  unloadBefore,
  type HistoryLoadKind,
  type HistoryPage,
} from "@/features/smith/conversation-history-window"
import {
  createHeadPrefetcher,
  headChunk,
  shouldPrefetchHeadWhenIdle,
} from "@/features/smith/history-head-prefetch"
import { whenIdle } from "@/lib/when-idle"
import { settle } from "@/lib/settle"
import { getShellLayout } from "@/hooks/use-shell-layout"
import { useUserMessageEdit } from "@/features/smith/use-user-message-edit"
import { isNoProject, shownFolder } from "@/lib/smith/no-project"

const INITIAL_SIDEBAR_BOOTSTRAP_PROJECT_COUNT = 6
function afterNextPaint(task: () => void) {
  window.requestAnimationFrame(() => window.setTimeout(task, 0))
}

function refreshComposerPendingMessagesFrom(
  composerStore: SmithStore<AppShellComposerSnapshot>,
  pendingDraftFollowUpsStore: SmithStore<
    Array<{
      message: string
      images: Array<PromptImage>
      streamingBehavior: "steer" | "followUp"
      optimisticId?: string
    }>
  >,
  pendingMessagesStore: SmithStore<Array<PendingComposerMessage>>
) {
  const pendingDraftFollowUpMessages = pendingDraftFollowUpsStore.state.map(
    (message, index) => ({
      pendingId: message.optimisticId || `pending-draft:${index}`,
      text: message.message,
      images: message.images,
      streamingBehavior: message.streamingBehavior,
    })
  )
  const currentComposerSnapshot = composerStore.state
  setStoreState(composerStore, {
    ...currentComposerSnapshot,
    currentPendingMessages: currentComposerSnapshot.disabled
      ? []
      : [...pendingDraftFollowUpMessages, ...pendingMessagesStore.state],
  })
}
type AppShellAgentWorkspaceProps = {
  viewerContextId: string
  agentId?: string
  view?: WindowView
  onSelectAgent?: (
    agentId?: string,
    options?: SelectAgentNavigationOptions
  ) => void
  sidebar: React.ReactNode
  sidebarStore: AppShellSidebarStore
  agentSearchInputRef: React.RefObject<HTMLInputElement | null>
}

function pageOptions(options: CreateAgentOptions | undefined) {
  return options?.view
    ? { view: options.view, replace: options.replace }
    : undefined
}

function AppShellAgentWorkspace(
  props: AppShellAgentWorkspaceProps & {
    ref?: React.Ref<AppShellAgentWorkspaceHandle>
  }
) {
  return useAppShellAgentWorkspaceView(props)
}

function useAppShellAgentWorkspaceView({
  viewerContextId,
  agentId,
  view,
  onSelectAgent,
  sidebar,
  sidebarStore,
  agentSearchInputRef,
  ref,
}: AppShellAgentWorkspaceProps & {
  ref?: React.Ref<AppShellAgentWorkspaceHandle>
}) {
  const machineId = useMachineId()
  const queryClient = useQueryClient()
  const [agentStore] = React.useState<SmithStore<AgentState>>(() =>
    createSmithStore(createInitialAgentState())
  )
  const agentStateRef = React.useRef(agentStore.state)
  const [appUiStore] = React.useState<SmithStore<AppShellUiState>>(() =>
    createSmithStore<AppShellUiState>(
      {
        currentTab: "conversation",
        initialLoadingAgentId: agentId || null,
        loadingAgentId: null,
      },
      shallowRecordEqual
    )
  )
  const [desktopSidebarStore] = React.useState<DesktopSidebarStore>(() =>
    createSmithStore(createDesktopSidebarState())
  )
  const [phoneSidebarStore] = React.useState<SmithStore<PhoneSidebarState>>(
    () => createSmithStore(createPhoneSidebarState())
  )
  const setCurrentTab: React.Dispatch<React.SetStateAction<string>> = (
    action
  ) => {
    setStoreField(appUiStore, "currentTab", action)
  }
  const setLoadingAgentId: React.Dispatch<
    React.SetStateAction<string | null>
  > = (action) => {
    setStoreField(appUiStore, "loadingAgentId", action)
  }
  const previousRouteAgentIdRef = React.useRef(agentId)
  const [composerDraftSeedStore] = React.useState<
    SmithStore<{ text: string; skillName?: string; syncNonce: number }>
  >(() =>
    createSmithStore({
      text: "",
      syncNonce: 0,
    })
  )
  const [composerImagesStore] = React.useState<SmithStore<Array<PromptImage>>>(
    () => createSmithStore<Array<PromptImage>>([])
  )
  const composerImagesRef = React.useRef<Array<PromptImage>>([])
  const composerLineCommentsRef = React.useRef<Array<ComposerLineComment>>([])
  const [composerLineComments, setComposerLineCommentsState] = React.useState<
    Array<ComposerLineComment>
  >([])
  const [displaySettingsStore] = React.useState<
    SmithStore<AppShellDisplaySettingsState>
  >(() =>
    createSmithStore<AppShellDisplaySettingsState>(
      {
        autoScrollEnabled: false,
        centerMessages: true,
        hideToolBlocks: false,
      },
      shallowRecordEqual
    )
  )
  const displaySettingsRef = React.useRef(displaySettingsStore.state)
  const hideToolBlocksRef = React.useRef(
    displaySettingsStore.state.hideToolBlocks
  )
  const setHideToolBlocks: React.Dispatch<React.SetStateAction<boolean>> = (
    action
  ) => {
    const current = displaySettingsStore.state
    const nextHideToolBlocks = applyStoreAction(current.hideToolBlocks, action)
    if (nextHideToolBlocks === current.hideToolBlocks) return
    const next = { ...current, hideToolBlocks: nextHideToolBlocks }
    displaySettingsRef.current = next
    hideToolBlocksRef.current = next.hideToolBlocks
    setStoreState(displaySettingsStore, next)
  }
  const setCenterMessages: React.Dispatch<React.SetStateAction<boolean>> = (
    action
  ) => {
    const current = displaySettingsStore.state
    const nextCenterMessages = applyStoreAction(current.centerMessages, action)
    if (nextCenterMessages === current.centerMessages) return
    const next = { ...current, centerMessages: nextCenterMessages }
    displaySettingsRef.current = next
    setStoreState(displaySettingsStore, next)
  }
  const setAutoScrollEnabled: React.Dispatch<React.SetStateAction<boolean>> = (
    action
  ) => {
    const current = displaySettingsStore.state
    const nextAutoScrollEnabled = applyStoreAction(
      current.autoScrollEnabled,
      action
    )
    if (nextAutoScrollEnabled === current.autoScrollEnabled) return
    const next = { ...current, autoScrollEnabled: nextAutoScrollEnabled }
    displaySettingsRef.current = next
    setStoreState(displaySettingsStore, next)
  }
  const [awaitingFirstTurnStore] = React.useState<SmithStore<boolean>>(() =>
    createSmithStore(false)
  )
  const [pendingDraftPromptStore] = React.useState<
    SmithStore<{
      ownerKey: string
      message: string
      images: Array<PromptImage>
      streamingBehavior?: StreamingBehavior
      optimisticId?: string
      optimisticSidebarAgentId?: string
    } | null>
  >(() =>
    createSmithStore<{
      ownerKey: string
      message: string
      images: Array<PromptImage>
      streamingBehavior?: StreamingBehavior
      optimisticId?: string
      optimisticSidebarAgentId?: string
    } | null>(null)
  )
  const [pendingDraftFollowUpsStore] = React.useState<
    SmithStore<
      Array<{
        message: string
        images: Array<PromptImage>
        streamingBehavior: "steer" | "followUp"
        optimisticId?: string
      }>
    >
  >(() =>
    createSmithStore<
      Array<{
        message: string
        images: Array<PromptImage>
        streamingBehavior: "steer" | "followUp"
        optimisticId?: string
      }>
    >([])
  )
  const [isSubmittingStore] = React.useState<SmithStore<boolean>>(() =>
    createSmithStore(false)
  )
  const [pendingMessagesStore] = React.useState<
    SmithStore<Array<PendingComposerMessage>>
  >(() => createSmithStore<Array<PendingComposerMessage>>([]))
  const [notificationStore] = React.useState<
    SmithStore<AppShellNotificationState>
  >(() =>
    createSmithStore<AppShellNotificationState>(
      {
        desktopNotificationPermission: "unsupported",
        agentDoneDesktopNotificationsEnabled: true,
        agentDoneEvents: [],
        agentDoneSoundEnabled: true,
      },
      shallowRecordEqual
    )
  )
  const setAgentDoneEvents: React.Dispatch<
    React.SetStateAction<Array<AgentDoneEvent>>
  > = (action) => {
    setStoreField(notificationStore, "agentDoneEvents", action)
  }
  const setAgentDoneSoundEnabled: React.Dispatch<
    React.SetStateAction<boolean>
  > = (action) => {
    setStoreField(notificationStore, "agentDoneSoundEnabled", action)
  }
  const setAgentDoneDesktopNotificationsEnabled: React.Dispatch<
    React.SetStateAction<boolean>
  > = (action) => {
    setStoreField(
      notificationStore,
      "agentDoneDesktopNotificationsEnabled",
      action
    )
  }
  const setDesktopNotificationPermission: React.Dispatch<
    React.SetStateAction<DesktopNotificationPermission>
  > = (action) => {
    setStoreField(notificationStore, "desktopNotificationPermission", action)
  }
  const [draftFlowStore] = React.useState<SmithStore<AppShellDraftFlowState>>(
    () =>
      createSmithStore<AppShellDraftFlowState>(
        {
          draftAgentLoadingOwnerKey: null,
          storedDraftProject: "",
        },
        shallowRecordEqual
      )
  )
  const setDraftAgentLoadingOwnerKey: React.Dispatch<
    React.SetStateAction<string | null>
  > = (action) => {
    setStoreField(draftFlowStore, "draftAgentLoadingOwnerKey", action)
  }
  const setStoredDraftProject: React.Dispatch<React.SetStateAction<string>> = (
    action
  ) => {
    setStoreField(draftFlowStore, "storedDraftProject", action)
  }
  const [recentProjectsStore] = React.useState<SmithStore<Array<string>>>(() =>
    createSmithStore<Array<string>>([], sameStringArray)
  )
  const setRecentProjects: React.Dispatch<
    React.SetStateAction<Array<string>>
  > = (action) => {
    const current = recentProjectsStore.state
    const next = applyStoreAction(current, action)
    if (next === current) return
    setStoreState(recentProjectsStore, next)
  }
  const { isMobile, openMobile, openMobileSettled, setOpenMobile } =
    useSidebar()
  const fileInputRef = React.useRef<HTMLInputElement | null>(null)
  const composerPanelRef = React.useRef<ComposerPanelHandle | null>(null)
  const [composerStore] = React.useState<SmithStore<AppShellComposerSnapshot>>(
    () =>
      createSmithStore(
        createInitialAppShellComposerSnapshot(viewerContextId),
        sameAppShellComposerSnapshot
      )
  )
  const setComposerLineComments: React.Dispatch<
    React.SetStateAction<Array<ComposerLineComment>>
  > = (action) => {
    const current = composerLineCommentsRef.current
    const next = applyStoreAction(current, action)
    if (next === current) return

    composerLineCommentsRef.current = next
    setComposerLineCommentsState(next)
    const currentComposerSnapshot = composerStore.state
    setStoreState(composerStore, {
      ...currentComposerSnapshot,
      composerLineComments: currentComposerSnapshot.disabled ? [] : next,
    })
  }
  const [contextUsageStore] = React.useState<
    SmithStore<AgentState["contextUsage"]>
  >(() => createSmithStore<AgentState["contextUsage"]>(undefined))
  const [contextUsageThrottler] = React.useState(
    () =>
      new Throttler(
        (contextUsage: AgentState["contextUsage"]) => {
          setStoreState(contextUsageStore, contextUsage)
        },
        {
          key: "smith.composer.context-usage",
          wait: 250,
          leading: true,
          trailing: true,
        }
      )
  )
  React.useEffect(
    () => () => {
      contextUsageThrottler.flush()
      contextUsageThrottler.cancel()
    },
    [contextUsageThrottler]
  )
  const setComposerDraftSeed: React.Dispatch<
    React.SetStateAction<{
      text: string
      skillName?: string
      syncNonce: number
    }>
  > = (action) => {
    const current = composerDraftSeedStore.state
    const next = applyStoreAction(current, action)
    if (next === current) return
    batch(() => {
      setStoreState(composerDraftSeedStore, next)
      const currentComposerSnapshot = composerStore.state
      setStoreState(composerStore, {
        ...currentComposerSnapshot,
        composerSkill: currentComposerSnapshot.disabled
          ? undefined
          : next.skillName,
        composerSyncNonce: next.syncNonce,
        composerText: currentComposerSnapshot.disabled ? "" : next.text,
      })
    })
  }
  const setComposerImages: React.Dispatch<
    React.SetStateAction<Array<PromptImage>>
  > = (action) => {
    const current = composerImagesStore.state
    const next = applyStoreAction(current, action)
    if (next === current) return
    composerImagesRef.current = next
    batch(() => {
      setStoreState(composerImagesStore, next)
      const currentComposerSnapshot = composerStore.state
      setStoreState(composerStore, {
        ...currentComposerSnapshot,
        composerImages: currentComposerSnapshot.disabled ? [] : next,
      })
    })
  }
  const setComposerContextUsage = (
    contextUsage: AgentState["contextUsage"]
  ) => {
    contextUsageThrottler.maybeExecute(contextUsage)
  }
  const setComposerStreaming = (streaming: boolean) => {
    const currentComposerSnapshot = composerStore.state
    setStoreState(composerStore, {
      ...currentComposerSnapshot,
      isStreaming: currentComposerSnapshot.disabled ? false : streaming,
    })
  }
  const commandPaletteRef = React.useRef<AppShellCommandPaletteHandle | null>(
    null
  )
  const commandPaletteOpenRef = React.useRef(false)
  const addProjectDialogRef =
    React.useRef<AppShellAddProjectDialogHandle | null>(null)
  const addProjectOpenRef = React.useRef(false)
  const moveAgentProjectDialogRef =
    React.useRef<AppShellAddProjectDialogHandle | null>(null)
  const moveAgentProjectOpenRef = React.useRef(false)
  const moveAgentProjectTargetRef = React.useRef<AgentListEntry | null>(null)
  const renameDialogRef = React.useRef<RenameAgentDialogHandle | null>(null)
  const renameOpenRef = React.useRef(false)
  const deleteDialogRef = React.useRef<DeleteAgentsDialogHandle | null>(null)
  const deleteOpenRef = React.useRef(false)
  const deleteOldProjectAgentsDialogRef =
    React.useRef<DeleteOldProjectAgentsDialogHandle | null>(null)
  const deleteOldProjectAgentsOpenRef = React.useRef(false)
  const forkDialogRef = React.useRef<ForkAgentDialogHandle | null>(null)
  const forkOpenRef = React.useRef(false)
  const treeDialogRef = React.useRef<AppShellTreeDialogHandle | null>(null)
  const treeOpenRef = React.useRef(false)
  const gitCommitDialogRef =
    React.useRef<GitCommitDialogControllerHandle | null>(null)
  const gitCommitOpenRef = React.useRef(false)
  const agentsDialogRef = React.useRef<AppShellAgentsDialogHandle | null>(null)
  const agentsOpenRef = React.useRef(false)
  const settingsDialogRef = React.useRef<AppShellSettingsDialogHandle | null>(
    null
  )
  const settingsOpenRef = React.useRef(false)
  const authDialogRef = React.useRef<AppShellAuthDialogHandle | null>(null)
  const authOpenRef = React.useRef(false)
  const modelOpenRef = React.useRef(false)
  const uiRequestDialogRef = React.useRef<AppShellUiRequestDialogHandle | null>(
    null
  )
  const uiRequestOpenRef = React.useRef(false)
  const paneAreaRef = React.useRef<PaneAreaHandle | null>(null)
  const conversationFrameRef =
    React.useRef<AppShellConversationFrameHandle | null>(null)
  const historyLoadRef = React.useRef<HistoryLoadKind | null>(null)
  const historyLoadResultRef = React.useRef<Promise<boolean> | null>(null)
  const [historyLoad, setHistoryLoad] = React.useState<HistoryLoadKind | null>(
    null
  )
  const lastSyncedEditorTextRef = React.useRef("")
  const publishSidebarActiveAgent = (
    activeAgent: {
      draft?: boolean
      agentFile?: string
      agentId?: string
      agentKey?: string
      agentPath?: string
    },
    routeAgentId = agentId
  ) => {
    const activeAgentId =
      activeAgent.agentId || (activeAgent.agentKey ? undefined : routeAgentId)
    const activeSidebarAgentId = activeAgent.draft
      ? ""
      : activeAgentId?.trim() || ""
    const activeSidebarAgentPath = activeAgent.draft
      ? ""
      : (activeAgent.agentFile || activeAgent.agentPath || "").trim()
    const activeSidebarAgentKey = activeAgent.draft
      ? ""
      : agentNotificationKey({
          agentFile: activeSidebarAgentPath,
          agentId: activeSidebarAgentId,
        }) ||
        activeAgent.agentKey?.trim() ||
        ""

    sidebarStore.setSidebarState((current) => {
      if (
        current.activeSidebarAgentId === activeSidebarAgentId &&
        current.activeSidebarAgentKey === activeSidebarAgentKey &&
        current.activeSidebarAgentPath === activeSidebarAgentPath
      ) {
        return current
      }

      return {
        activeSidebarAgentId,
        activeSidebarAgentKey,
        activeSidebarAgentPath,
      }
    })
  }
  const setAgentState: React.Dispatch<React.SetStateAction<AgentState>> = (
    action
  ) => {
    const currentRefState = agentStateRef.current
    const nextState =
      typeof action === "function"
        ? (action as (current: AgentState) => AgentState)(currentRefState)
        : action
    const currentStoreState = agentStore.state
    if (
      Object.is(currentRefState, nextState) &&
      Object.is(currentStoreState, nextState)
    ) {
      return
    }

    agentStateRef.current = nextState
    setStoreState(agentStore, nextState)
    publishSidebarActiveAgent(nextState)
  }
  const composerTextRef = React.useRef(composerDraftSeedStore.state.text)
  const composerSkillRef = React.useRef<string | undefined>(
    composerDraftSeedStore.state.skillName
  )
  const pendingRouteAgentIdRef = React.useRef<string | undefined>(undefined)
  const pendingRouteAgentPathRef = React.useRef<string | undefined>(undefined)
  const pendingUiRequestHandlerRef = React.useRef(
    (request: ExtensionUiEvent) => {
      uiRequestDialogRef.current?.open(request)
    }
  )
  const dismissUiRequestRef = React.useRef((id: string) => {
    uiRequestDialogRef.current?.close(id)
  })
  const autoAddedAgentProjectKeysRef = React.useRef<Set<string>>(new Set())
  const pendingMobileSidebarPromptFocusRef = React.useRef(false)
  const [conversationItemsStore] = React.useState<ConversationItemsStore>(() =>
    createConversationItemsStore(agentStore.state.items)
  )
  const historyPageUrl = (
    agentId: string,
    searchParams: Record<string, number>
  ) =>
    buildRequestUrl("/api/agent/history", {
      machineId,
      contextId: viewerContextId,
      agentId,
      searchParams,
    })
  const [headPrefetcher] = React.useState(() =>
    createHeadPrefetcher(async (agentId, limit) => {
      const history = await fetchJson<
        Extract<AgentHistoryResponse, { ok: true }>
      >(historyPageUrl(agentId, { after: 0, limit }))
      return history
    })
  )
  const [prefetchHistoryHead] = React.useState(() => () => {
    headPrefetcher.prefetch(agentStateRef.current)
  })
  const showHistoryPage = (
    kind: HistoryLoadKind,
    before: AgentState,
    history: HistoryPage & { totalCount: number }
  ) => {
    const latestState = agentStateRef.current
    if (
      latestState.agentKey !== before.agentKey ||
      latestState.historyOffset !== before.historyOffset ||
      latestState.headItems !== before.headItems
    ) {
      return false
    }
    if (kind === "older") {
      const tail = prependTailPage(latestState, history)
      const nextState = {
        ...latestState,
        ...tail,
        historyTotalCount: history.totalCount,
      }
      conversationItemsStore.setItems(nextState.items)
      setAgentState(nextState)
      return true
    }
    const headItems = appendHeadPage(latestState, history)
    if (!headItems) return false
    setAgentState({
      ...latestState,
      headItems,
      historyTotalCount: history.totalCount,
    })
    return true
  }
  const showPrefetchedHead = (
    kind: HistoryLoadKind,
    before: AgentState
  ): boolean | undefined => {
    if (kind === "older") return undefined
    const chunk = headChunk(
      headPrefetcher.ready(before),
      kind === "first" ? 0 : before.headItems.length
    )
    if (!chunk) return undefined
    const shown = showHistoryPage(kind, before, {
      offset: chunk.offset,
      items: chunk.items,
      totalCount: before.historyTotalCount,
    })
    if (shown && chunk.more) {
      const agentKey = before.agentKey
      afterNextPaint(() => {
        const current = agentStateRef.current
        if (current.agentKey !== agentKey || historyLoadRef.current) return
        if (!nextHeadPageRequest(current)) return
        showPrefetchedHead("forward", current)
      })
    }
    return shown
  }
  const loadHistoryPage = async (kind: HistoryLoadKind) => {
    const currentState = agentStateRef.current
    const agentId = currentState.agentId?.trim()
    if (historyLoadRef.current || currentState.draft || !agentId) return false
    const request =
      kind === "older"
        ? olderTailPageRequest(currentState)
        : kind === "first"
          ? firstHeadPageRequest(currentState)
          : nextHeadPageRequest(currentState)
    if (!request) return false
    const cached = showPrefetchedHead(kind, currentState)
    if (cached !== undefined) return cached

    historyLoadRef.current = kind
    setHistoryLoad(kind)
    let applied = false
    const prefetched =
      kind === "first" ? await headPrefetcher.pending(currentState) : null
    if (prefetched) {
      applied = showPrefetchedHead(kind, currentState) ?? false
    } else {
      const result = await settle(
        fetchJson<Extract<AgentHistoryResponse, { ok: true }>>(
          historyPageUrl(agentId, request)
        )
      )
      if (!result.ok) {
        const error = result.error
        toast.error(
          kind === "older"
            ? "Could not load earlier messages"
            : "Could not load the first messages",
          {
            description: error instanceof Error ? error.message : String(error),
          }
        )
      } else {
        applied = showHistoryPage(kind, currentState, result.value)
      }
    }
    historyLoadRef.current = null
    setHistoryLoad(null)
    return applied
  }
  const loadHistory = (kind: HistoryLoadKind) => {
    if (historyLoadRef.current === kind && historyLoadResultRef.current) {
      return historyLoadResultRef.current
    }
    const result = loadHistoryPage(kind)
    if (historyLoadRef.current === kind) historyLoadResultRef.current = result
    return result
  }
  const unloadHistory = (start: ConversationItem) => {
    const current = agentStateRef.current
    if (historyLoadRef.current) return
    if (conversationItemsStore.getSnapshot().items !== current.items) return
    const next = unloadBefore(current, start, isLocalOnlyConversationItem)
    if (!next) return
    conversationItemsStore.setItems(next.items)
    setAgentState({ ...current, ...next })
  }
  const canLoadHistoryHead = useMachineFeature("conversation-history-after")
  const idleHeadPrefetch = useSelector(agentStore, (state) =>
    shouldPrefetchHeadWhenIdle(state) ? `${state.agentKey}` : undefined
  )
  React.useEffect(() => {
    if (!idleHeadPrefetch || !canLoadHistoryHead) return
    return whenIdle(() => headPrefetcher.prefetch(agentStateRef.current))
  }, [idleHeadPrefetch, canLoadHistoryHead, headPrefetcher])
  const [workingStateStore] = React.useState<
    SmithStore<AppShellWorkingState | null>
  >(() => createSmithStore<AppShellWorkingState | null>(null, sameWorkingState))
  const compactRunningRef = React.useRef(false)
  const compactAbortRequestedRef = React.useRef(false)
  const setCompactRunningState = (running: boolean) => {
    compactRunningRef.current = running
    if (running) {
      compactAbortRequestedRef.current = false
    }
  }
  const setAwaitingFirstTurn: React.Dispatch<React.SetStateAction<boolean>> = (
    action
  ) => {
    const current = awaitingFirstTurnStore.state
    const next = applyStoreAction(current, action)
    if (next === current) return
    batch(() => {
      setStoreState(awaitingFirstTurnStore, next)
      const currentComposerSnapshot = composerStore.state
      setStoreState(composerStore, {
        ...currentComposerSnapshot,
        awaitingFirstTurn: currentComposerSnapshot.disabled ? false : next,
      })
      if (next && !agentStateRef.current.streaming) {
        setStoreState(workingStateStore, {
          label: AWAITING_FIRST_RESPONSE_WORKING_LABEL,
        })
      } else if (
        !next &&
        workingStateStore.state?.label === AWAITING_FIRST_RESPONSE_WORKING_LABEL
      ) {
        setStoreState(workingStateStore, null)
      }
    })
  }
  const setIsSubmitting: React.Dispatch<React.SetStateAction<boolean>> = (
    action
  ) => {
    const current = isSubmittingStore.state
    const next = applyStoreAction(current, action)
    if (next === current) return
    batch(() => {
      setStoreState(isSubmittingStore, next)
      const currentComposerSnapshot = composerStore.state
      setStoreState(composerStore, {
        ...currentComposerSnapshot,
        isSubmitting: currentComposerSnapshot.disabled ? false : next,
      })
    })
  }
  const refreshComposerPendingMessages = () => {
    refreshComposerPendingMessagesFrom(
      composerStore,
      pendingDraftFollowUpsStore,
      pendingMessagesStore
    )
  }
  const setPendingDraftPrompt: React.Dispatch<
    React.SetStateAction<{
      ownerKey: string
      message: string
      images: Array<PromptImage>
      streamingBehavior?: StreamingBehavior
      optimisticId?: string
      optimisticSidebarAgentId?: string
    } | null>
  > = (action) => {
    const current = pendingDraftPromptStore.state
    const next = applyStoreAction(current, action)
    if (next === current) return
    batch(() => {
      setStoreState(pendingDraftPromptStore, next)
      if (next) {
        setStoreState(workingStateStore, {
          label: "Waiting for new agent…",
        })
      } else if (workingStateStore.state?.label === "Waiting for new agent…") {
        setStoreState(workingStateStore, null)
      }
    })
  }
  const setPendingDraftFollowUps: React.Dispatch<
    React.SetStateAction<
      Array<{
        message: string
        images: Array<PromptImage>
        streamingBehavior: "steer" | "followUp"
        optimisticId?: string
      }>
    >
  > = (action) => {
    const current = pendingDraftFollowUpsStore.state
    const next = applyStoreAction(current, action)
    if (next === current) return
    batch(() => {
      setStoreState(pendingDraftFollowUpsStore, next)
      refreshComposerPendingMessages()
    })
  }
  const setPendingMessages: React.Dispatch<
    React.SetStateAction<Array<PendingComposerMessage>>
  > = (action) => {
    const current = pendingMessagesStore.state
    const next = applyStoreAction(current, action)
    if (next === current) return
    batch(() => {
      setStoreState(pendingMessagesStore, next)
      refreshComposerPendingMessages()
    })
  }
  const pendingQueueSaveCountRef = React.useRef(0)
  const setServerPendingMessages: React.Dispatch<
    React.SetStateAction<Array<PendingComposerMessage>>
  > = (action) => {
    if (pendingQueueSaveCountRef.current > 0) return
    setPendingMessages(action)
  }
  const setConversationItems = (items: Array<ConversationItem>) => {
    conversationItemsStore.setItems(items)
  }
  const setWorkingState = (state: AppShellWorkingState | null) => {
    setStoreState(workingStateStore, state)
  }
  const addOptimisticUserMessage = (options: {
    message: string
    images: Array<PromptImage>
    queued: boolean
    streamingBehavior?: StreamingBehavior
  }) => {
    const pendingId = createOptimisticPendingId()
    noteSentMessage(options.message)
    const item = {
      kind: "user",
      itemKey: `pending:${pendingId}`,
      pendingId,
      text: options.message,
      images: options.images.map((image) => ({
        mimeType: image.mimeType,
        url: image.previewUrl,
      })),
      queued: options.queued,
      streamingBehavior: options.streamingBehavior,
    } satisfies UserConversationItem

    const currentState = agentStateRef.current
    const nextItems = insertOptimisticUserItem(currentState.items, item)
    if (nextItems !== currentState.items) {
      const nextState = { ...currentState, items: nextItems }
      agentStateRef.current = nextState
      conversationItemsStore.setItems(nextItems)
      setAgentState(nextState)
    }

    return pendingId
  }
  const removeOptimisticUserMessage = (pendingId: string | undefined) => {
    if (!pendingId) return

    const currentState = agentStateRef.current
    const nextItems = removeOptimisticUserItem(currentState.items, pendingId)
    if (nextItems === currentState.items) return

    const nextState = { ...currentState, items: nextItems }
    agentStateRef.current = nextState
    conversationItemsStore.setItems(nextItems)
    setAgentState(nextState)
  }

  const {
    colorMode: currentThemeColorMode,
    previewThemeFamily,
    setColorMode,
    setThemeFamily,
    systemTheme,
    themeFamily: currentTheme,
  } = useSmithTheme()
  const { initialLoadingAgentId, loadingAgentId } = useSelector(
    appUiStore,
    (state) => ({
      initialLoadingAgentId: state.initialLoadingAgentId,
      loadingAgentId: state.loadingAgentId,
    }),
    { compare: shallowRecordEqual }
  )
  const { draftAgentLoadingOwnerKey, storedDraftProject } =
    useSelector(draftFlowStore)
  const agentState = useSelector(
    agentStore,
    (currentAgentState) => ({
      cwd: currentAgentState.cwd,
      project: currentAgentState.project,
      draft: currentAgentState.draft,
      agentFile: currentAgentState.agentFile,
      agentId: currentAgentState.agentId,
      agentKey: currentAgentState.agentKey,
    }),
    { compare: shallowRecordEqual }
  )
  const showConversation = () => {
    if (isMobile) setCurrentTab("conversation")
    else showTab(desktopSidebarStore, "conversation")
  }

  const openFileViewTab = (path: string, options?: OpenProjectFileOptions) => {
    if (!path) return
    batch(() => {
      if (isMobile) {
        setCurrentTab("git")
        openRightSidebarFile(phoneSidebarStore, path, { pin: true })
        return
      }
      showPanes(desktopSidebarStore, (layout) =>
        openTabWithRoom(
          layout,
          fileTabRowItem(path),
          getShellLayout().panesWidth,
          options
        )
      )
    })
  }

  const fileEditCwd = normalizeCwd(agentState.cwd)
  const dirtyFileEditPaths = useDirtyProjectFilePaths(machineId, fileEditCwd)

  React.useEffect(() => {
    for (const path of dirtyFileEditPaths) {
      if (isMobile) pinRightSidebarFile(phoneSidebarStore, path)
      else
        changeLayout(desktopSidebarStore, (layout) =>
          pinTab(layout, fileTabRowItem(path))
        )
    }
  }, [desktopSidebarStore, dirtyFileEditPaths, isMobile, phoneSidebarStore])

  const discardFileEdits = (paths: Array<string>) => {
    const dirty = getDirtyProjectFilePaths(machineId, fileEditCwd).filter(
      (path) => paths.includes(path)
    )
    if (dirty.length > 0) {
      const names = dirty.map((path) => path.split("/").at(-1) || path)
      const message =
        dirty.length === 1
          ? `Discard your unsaved changes to ${names[0]}?`
          : `Discard your unsaved changes to ${dirty.length} files (${names.join(", ")})?`
      if (!window.confirm(message)) return false
    }
    endProjectFileEdits(machineId, fileEditCwd, paths)
    return true
  }

  const closeSidebarTabs = (items: Array<TabRowItem>) => {
    const paths = items.map(filePathOfTabRowItem).filter(Boolean)
    if (paths.length > 0 && !discardFileEdits(paths)) return false
    changeLayout(desktopSidebarStore, (layout) => closeTabs(layout, items))
    return true
  }

  const phoneFileTabs = () =>
    selectRightSidebarVisibleFileTabs(phoneSidebarStore.state)
  const phoneFileActions = {
    onCloseFile: (path: string) => {
      if (!discardFileEdits([path])) return
      closeRightSidebarFile(phoneSidebarStore, path)
    },
    onCloseOtherFiles: (path: string) => {
      if (!discardFileEdits(phoneFileTabs().filter((tab) => tab !== path)))
        return
      closeOtherRightSidebarFiles(phoneSidebarStore, path)
    },
    onCloseFilesToRight: (path: string) => {
      const tabs = phoneFileTabs()
      const index = tabs.indexOf(path)
      if (index >= 0 && !discardFileEdits(tabs.slice(index + 1))) return
      closeRightSidebarFilesToRight(phoneSidebarStore, path)
    },
    onCloseAllFiles: () => {
      if (!discardFileEdits(phoneFileTabs())) return
      closeAllRightSidebarFiles(phoneSidebarStore)
    },
  }

  const mobileTabRowActions: TabRowActions = {
    setView: setCurrentTab,
    setSidebarTab: (tab) => setRightSidebarActiveTab(phoneSidebarStore, tab),
    setActiveFile: (path) =>
      setStoreField(phoneSidebarStore, "fileActivePath", path),
  }

  const hasNoProject = isNoProject(shownFolder(agentState))
  const hasFeature = useMachineFeatureCheck(hasNoProject)
  const offersNoProject = useOffersNoProject()
  const offersMainAgent = useOffersMainAgent()
  const shownProject = useShownProject({
    machineId,
    agentId: agentState.draft ? undefined : agentId,
    agentProject: (agentState.project ?? agentState.cwd)?.trim() ?? "",
    startProject:
      view === "start" && agentState.draft
        ? (agentState.cwd?.trim() ?? "")
        : "",
  })
  const lastStartProjectRef = React.useRef("")
  const readExternalTabs = () =>
    externalPluginTabs(
      readTabPlugins(queryClient, { machineId, viewerContextId })
    )
  const isSidebarTabAvailable = (tab: RightSidebarTabValue) => {
    if (!isPluginRightSidebarTab(tab)) return true
    if (externalPluginIdOf(tab))
      return readExternalTabs().some(({ id }) => id === tab)
    const plugin = rightSidebarPluginTabs().find(({ id }) => id === tab)
    return (
      plugin !== undefined &&
      isPluginTabOffered(plugin, {
        hasFeature,
        hasProject: Boolean(shownProject.project),
      })
    )
  }

  const openRightSidebarTab = (
    tab: Exclude<RightSidebarTabValue, "document">
  ) => {
    if (!isSidebarTabAvailable(tab)) return
    if (isMobile) {
      batch(() => selectTabRowItem(tab, mobileTabRowActions))
      return
    }
    showPanes(desktopSidebarStore, (layout) =>
      openTabWithRoom(layout, tab, getShellLayout().panesWidth)
    )
  }

  useSmithEvent("smith:open-sidebar-tab", (detail) => {
    openRightSidebarTab(detail.tab)
  })

  const arrangeTabsOnPhone = (
    changes: ReadonlyArray<TabsChange>,
    openable: ReturnType<typeof openableTabs>
  ) => {
    const layout = createLayout()
    const nameOf = (item: TabRowItem) => tabNameOf(item, openable, layout)
    const opens = changes.map(
      ({ action, before, file, side, tab, with: beside }) => {
        if (action !== "open" || side || beside || before)
          throw new Error(
            "The user has Smith open on a phone, which shows one tab at a time: only open works, without a place. Nothing changed."
          )
        const item =
          findTab(tab ?? "", { openable }, layout) ??
          (file ? fileTabRowItem(file) : undefined)
        if (!item) throw new Error(`There is no tab "${tab}". Nothing changed.`)
        return item
      }
    )
    for (const item of opens) {
      const path = filePathOfTabRowItem(item)
      if (path) openFileViewTab(path)
      else if (item === "conversation") showConversation()
      else selectTabRowItem(item, mobileTabRowActions)
    }
    const shown = opens.at(-1)
    return [
      shown ? `The phone shows ${nameOf(shown)} now.` : "",
      `The user has Smith open on a phone, which shows one tab at a time. Can open: conversation, ${openable.map(({ item }) => nameOf(item)).join(", ")}, and files by path.`,
    ]
      .filter(Boolean)
      .join("\n")
  }
  const arrangeTabs = (changes: ReadonlyArray<TabsChange>) => {
    const openable = openableTabs()
    if (isMobile) return arrangeTabsOnPhone(changes, openable)
    const pathsBefore = layoutFilePaths(desktopSidebarStore.state.layout)
    const text = paneAreaRef.current?.arrangeTabs(changes, {
      openable,
      hasUnsavedEdits: (path) =>
        getDirtyProjectFilePaths(machineId, fileEditCwd).includes(path),
    })
    if (!text) throw new Error("The panes are not on the screen now.")
    const paths = layoutFilePaths(desktopSidebarStore.state.layout)
    const closed = pathsBefore.filter((path) => !paths.includes(path))
    if (closed.length > 0) endProjectFileEdits(machineId, fileEditCwd, closed)
    return text
  }
  useSmithEvent("smith:tabs-request", ({ agentId, changes, id, ...detail }) => {
    if (detail.machineId !== machineId || agentId !== activeAgentId) return
    const reply = (body: { idleMs?: number; text?: string; error?: string }) =>
      void fetchJson(
        buildRequestUrl("/api/agent/tabs/reply", {
          machineId,
          contextId: viewerContextId,
        }),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id, contextId: viewerContextId, ...body }),
        }
      ).catch(() => {})
    if (!changes) {
      reply({ idleMs: msSincePageUse() })
      return
    }
    try {
      reply({ text: arrangeTabs(changes) })
    } catch (error) {
      reply({ error: error instanceof Error ? error.message : String(error) })
    }
  })

  const toggleRightSidebarPane = (pane: RightSidebarShortcutPane) => {
    if (!isSidebarTabAvailable(pane)) return
    if (isMobile) {
      const shown =
        selectedTabRowItem({
          view: appUiStore.state.currentTab,
          sidebarTab: phoneSidebarStore.state.activeTab,
          activeFilePath: phoneSidebarStore.state.fileActivePath,
          activeDocumentId: "",
        }) === pane
      selectTabRowItem(shown ? "conversation" : pane, mobileTabRowActions)
      return
    }

    const { layout } = desktopSidebarStore.state
    const lastTool = panesByFocus(layout).find(
      ({ shown }) => shown !== "conversation"
    )
    if (isItemOnScreen(layout, pane) && lastTool?.shown === pane)
      hideSidePanes(desktopSidebarStore)
    else openRightSidebarTab(pane)
  }

  const continuedAgentRef = React.useRef<string | undefined>(undefined)
  const agentIsLoading = agentState.draft
    ? Boolean(agentId)
    : agentId !== agentState.agentId
  const changeSidebarQuietly = useAgentSidebarLayout({
    machineId,
    agentId,
    continuedAgentRef,
    cwd: agentIsLoading ? "" : fileEditCwd,
    isMobile,
    isSameProject: (left, right) => {
      const projectOf = (id?: string) =>
        id ? projectOfAgentId(machineId, id) : lastStartProjectRef.current
      return projectOf(left) !== "" && projectOf(left) === projectOf(right)
    },
    shownProject,
    viewerContextId,
    sidebarStore: desktopSidebarStore,
  })
  React.useLayoutEffect(() => {
    lastStartProjectRef.current = shownProject.isStart
      ? shownProject.project
      : ""
  }, [shownProject.isStart, shownProject.project])
  useRememberedPhoneSidebar({
    store: phoneSidebarStore,
    machineId,
    viewerContextId,
    cwd: fileEditCwd,
    enabled: isMobile,
  })

  const sidebarWorkspaceVersion = useAppShellSidebarValue(
    sidebarStore,
    (snapshot) => snapshot.derived.workspaceVersion
  )
  void sidebarWorkspaceVersion
  const {
    baseSidebarProjects,
    projectStateByPath,
    projectIndexes,
    sidebarAgents,
    selectedSidebarAgents,
    sidebarAgentEntriesByKey,
  } = sidebarStore.getWorkspaceSnapshot()
  const agentsEventProjects = useAppShellSidebarValue(
    sidebarStore,
    (snapshot) => snapshot.state.agentsEvent?.projects || [],
    sameStringArray
  )
  const applySidebarAgentStatusRef = React.useRef((status: AgentStatusEvent) =>
    sidebarStore.hearAgentStatus(status)
  )
  const bindOptimisticSidebarAgentRef = React.useRef(
    (agent: { cwd?: string; agentId?: string; agentPath?: string }) => {
      sidebarStore.setProjectIndexDataByPath((current) =>
        bindOptimisticSidebarAgentEntries(current, agent)
      )
      sidebarStore.setAgentsEvent((current) => {
        if (!current?.projectIndexes) return current
        const projectIndexes = bindOptimisticSidebarAgentEntries(
          current.projectIndexes,
          agent
        )
        return projectIndexes === current.projectIndexes
          ? current
          : { ...current, projectIndexes }
      })
    }
  )
  const activeAgentFile = agentState.agentFile
  const activeAgentName = useSelector(agentStore, (state) =>
    state.agentName?.trim()
  )
  React.useEffect(() => {
    if (!activeAgentFile || !activeAgentName) return
    sidebarStore.setProjectIndexDataByPath((current) =>
      applyProjectIndexRename(current, activeAgentFile, activeAgentName)
    )
    sidebarStore.setAgentsEvent((current) =>
      updateAgentsEventProjectIndexes(current, (indexes) =>
        applyProjectIndexRename(indexes, activeAgentFile, activeAgentName)
      )
    )
  }, [activeAgentFile, activeAgentName, sidebarStore])
  const activeAgentId =
    agentState.agentId || (agentState.agentKey ? undefined : agentId)
  const shownPreviewsRef = React.useRef(new Set<string>())
  useSmithEvent("smith:preview-available", (detail) => {
    if (detail.machineId !== machineId) return
    const key = `${detail.agentId}:${detail.port}`
    if (!detail.open) {
      if (isMobile || detail.agentId !== activeAgentId) return
      if (shownPreviewsRef.current.has(key)) return
    }
    shownPreviewsRef.current.add(key)
    setBrowserMode(machineId, "preview")
    openRightSidebarTab("browser")
  })

  const showAgentFile = (target: {
    path: string
    line?: number
    endLine?: number
    pin?: boolean
  }) => {
    const file = {
      ...target,
      path: fileTabPath(target.path, normalizeCwd(agentStateRef.current.cwd)),
    }
    if (file.line)
      requestFileReveal(
        machineId,
        normalizeCwd(agentStateRef.current.cwd),
        file.path,
        {
          line: file.line,
          endLine: file.endLine,
        }
      )
    openFileViewTab(file.path, file.pin ? { pin: true } : undefined)
  }

  useSmithEvent("smith:open-file", (detail) => {
    if (detail.machineId !== machineId || detail.agentId !== activeAgentId)
      return
    showAgentFile(detail)
  })

  const openedAgentFilesRef = React.useRef(new Set<string>())
  useSmithEvent("smith:agent-open-file", (detail) => {
    if (detail.machineId !== machineId || detail.agentId !== activeAgentId)
      return
    if (openedAgentFilesRef.current.has(detail.callId)) return
    openedAgentFilesRef.current.add(detail.callId)
    const filesShown = isMobile
      ? phoneSidebarStore.state.activeTab === "files" &&
        appUiStore.state.currentTab === "git"
      : isFileOnScreen(desktopSidebarStore.state.layout)
    if (filesShown || (!isMobile && getOpenAgentFiles())) {
      showAgentFile(detail)
      return
    }
    toast(`${detail.agentId} opened ${formatFileReference(detail)}`, {
      id: `open-file:${detail.callId}`,
      ...(detail.note ? { description: detail.note } : {}),
      action: {
        label: "Show",
        onClick: () => {
          if (agentStateRef.current.agentId !== detail.agentId) {
            emitSmithEvent("smith:open-agent", { agentId: detail.agentId })
            return
          }
          showAgentFile(detail)
        },
      },
    })
  })
  const currentAgentQueryScope = agentScrollKey(agentState)
  const contextUsageAgentScopeRef = React.useRef("")
  React.useLayoutEffect(() => {
    if (contextUsageAgentScopeRef.current === currentAgentQueryScope) return
    contextUsageAgentScopeRef.current = currentAgentQueryScope
    contextUsageThrottler.cancel()
    setStoreState(contextUsageStore, agentStateRef.current.contextUsage)
  }, [contextUsageStore, contextUsageThrottler, currentAgentQueryScope])
  const initialRouteLoadingAgentId =
    initialLoadingAgentId && !agentState.agentKey ? initialLoadingAgentId : null
  const activeLoadingAgentId =
    loadingAgentId && loadingAgentId !== agentState.agentId
      ? loadingAgentId
      : initialRouteLoadingAgentId &&
          initialRouteLoadingAgentId !== agentState.agentId
        ? initialRouteLoadingAgentId
        : null
  const isAgentViewLoading = Boolean(activeLoadingAgentId)
  const loadingAgentSummary = activeLoadingAgentId
    ? sidebarAgents.find((agent) => agent.id === activeLoadingAgentId)
    : undefined
  const loadingAgentTitle = getAgentTitle(loadingAgentSummary)
  const loadingDisplayAgentTitle =
    loadingAgentTitle !== "New agent" ? loadingAgentTitle : "Loading agent…"
  const displayAgentCwd = isAgentViewLoading
    ? loadingAgentSummary?.cwd
    : shownFolder(agentState)
  React.useEffect(() => {
    const previousAgentId = previousRouteAgentIdRef.current
    previousRouteAgentIdRef.current = agentId

    if (previousAgentId === agentId) return

    const currentAgent = agentStateRef.current
    const optimisticAgentPath = agentId
      ? pendingRouteAgentPathRef.current ||
        sidebarStore.state.derived.sidebarAgents.find(
          (agent) => agent.id === agentId
        )?.path
      : undefined
    const optimisticActiveAgent = agentId
      ? currentAgent.draft || currentAgent.agentId !== agentId
        ? {
            agentId,
            agentPath: optimisticAgentPath,
          }
        : currentAgent
      : { draft: true }

    publishSidebarActiveAgent(optimisticActiveAgent, agentId)
    setStoreState(appUiStore, (current) => ({
      ...current,
      currentTab:
        current.currentTab === "git" || current.currentTab === "terminal"
          ? "conversation"
          : current.currentTab,
      initialLoadingAgentId: agentId ? current.initialLoadingAgentId : null,
      loadingAgentId:
        agentId && agentStateRef.current.agentId !== agentId ? agentId : null,
    }))
  }, [appUiStore, publishSidebarActiveAgent, agentId, sidebarStore])

  React.useEffect(() => {
    if (isMobile) return
    setCurrentTab((tab) =>
      tab === "git" || tab === "terminal" ? "conversation" : tab
    )
  }, [isMobile, setCurrentTab])

  const syncComposerDraft = (value: string, targetState?: AgentState) => {
    const target = targetState ?? agentStateRef.current
    const parsed = parseComposerSkillMessage(value)
    const nextText = parsed.matched ? parsed.text : value
    const nextSkill = parsed.matched ? parsed.skillName : undefined

    composerTextRef.current = nextText
    composerSkillRef.current = nextSkill

    const currentDraftSeed = composerDraftSeedStore.state
    if (
      currentDraftSeed.text !== nextText ||
      currentDraftSeed.skillName !== nextSkill
    ) {
      setStoreState(composerDraftSeedStore, {
        ...currentDraftSeed,
        text: nextText,
        skillName: nextSkill,
      })
    }

    rememberStoredPromptDraft(
      machineId,
      target,
      serializeComposerDraft({ text: nextText, skillName: nextSkill })
    )
  }

  const replaceComposerDraft = (
    value: string,
    targetState?: AgentState,
    options?: {
      forceSync?: boolean
    }
  ) => {
    const target = targetState ?? agentStateRef.current
    const parsed = parseComposerSkillMessage(value)
    const nextText = parsed.matched ? parsed.text : value
    const nextSkill = parsed.matched ? parsed.skillName : undefined

    composerTextRef.current = nextText
    composerSkillRef.current = nextSkill
    setComposerDraftSeed((current) => {
      const draftUnchanged =
        current.text === nextText && current.skillName === nextSkill
      const forceSync = options?.forceSync === true

      if (draftUnchanged && !forceSync) {
        return current
      }

      return {
        text: nextText,
        skillName: nextSkill,
        syncNonce: forceSync ? current.syncNonce + 1 : current.syncNonce,
      }
    })
    rememberStoredPromptDraft(
      machineId,
      target,
      serializeComposerDraft({ text: nextText, skillName: nextSkill })
    )
  }
  const replaceComposerDraftRef = useLatestRef(replaceComposerDraft)

  const applyStoredClientPreferences = () => {
    batch(() => {
      setStoredDraftProject(readStoredDraftProject(machineId) || "")
      setAgentDoneSoundEnabled(readStoredAgentDoneSoundEnabled())
      setAgentDoneDesktopNotificationsEnabled(
        readStoredAgentDoneDesktopNotificationsEnabled()
      )
      setHideToolBlocks(readStoredHideToolBlocks())
      setCenterMessages(readStoredCenterMessages())
      setAutoScrollEnabled(readStoredAutoScrollEnabled())
      setRecentProjects(readStoredRecentProjects(machineId))
      setDesktopNotificationPermission(getDesktopNotificationPermission())
    })
  }

  React.useEffect(() => {
    applyStoredClientPreferences()
  }, [])

  const openCommandPalette = () => {
    agentsDialogRef.current?.close()
    settingsDialogRef.current?.close()
    commandPaletteRef.current?.open()
  }

  const closeCommandPalette = () => {
    commandPaletteRef.current?.close()
  }

  const openMachines = () => {
    if (isMobile) setOpenMobile(false)
    openMachinesPalette()
  }

  const openProjects = () => {
    queueMachineAction(machineId, { type: "open-projects" })
  }
  const openOverview = () => {
    if (isMobile) setOpenMobile(false)
    queueMachineAction(machineId, { type: "open-overview" })
  }

  const openInbox = () => {
    if (isMobile) setOpenMobile(false)
    openInboxPalette()
  }

  const openAgentsDialog = () => {
    commandPaletteRef.current?.close()
    settingsDialogRef.current?.close()
    agentsDialogRef.current?.open()
  }

  const openSettingsDialog = () => {
    commandPaletteRef.current?.close()
    agentsDialogRef.current?.close()
    settingsDialogRef.current?.open()
  }

  const gitAvailable = hasFeature(GIT_FEATURE, GIT_FEATURE_MARKER)

  const openCommitDialog = () => {
    if (!gitAvailable) return
    commandPaletteRef.current?.close()
    agentsDialogRef.current?.close()
    settingsDialogRef.current?.close()
    gitCommitDialogRef.current?.open()
  }

  const invalidateGitActionQueries = async (cwd: string) => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: smithQueryKeys.gitStatus(viewerContextId, cwd),
        exact: true,
        refetchType: "active",
      }),
      queryClient.invalidateQueries({
        queryKey: smithQueryKeys.gitFiles(viewerContextId, cwd),
        exact: true,
        refetchType: "active",
      }),
      queryClient.invalidateQueries({
        queryKey: smithQueryKeys.gitBranches(viewerContextId, cwd),
        exact: true,
        refetchType: "active",
      }),
      queryClient.invalidateQueries({
        queryKey: smithQueryKeys.gitCommits(viewerContextId, cwd),
        exact: false,
        refetchType: "active",
      }),
      queryClient.invalidateQueries({
        queryKey: smithQueryKeys.projectFileTree(viewerContextId, cwd),
        exact: true,
        refetchType: "active",
      }),
      queryClient.invalidateQueries({
        queryKey: smithQueryKeys.gitFileReviews(viewerContextId, cwd),
        exact: false,
        refetchType: "active",
      }),
    ])
  }

  const { fetchChanges, fetching: gitFetching } = useGitFetch(
    viewerContextId,
    agentStore.state.cwd?.trim() || ""
  )
  const gitPushMutation = useMutation({
    mutationKey: smithQueryKeys.gitAction(
      viewerContextId,
      agentStore.state.cwd?.trim() || "",
      "push"
    ),
    mutationFn: async (cwd: string) =>
      await fetchJson<GitActionResponse>(
        buildRequestUrl("/api/git-push", {
          machineId,
          contextId: viewerContextId,
        }),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cwd }),
        }
      ),
    onSuccess: async (response, cwd) => {
      await queryClient.invalidateQueries({
        queryKey: smithQueryKeys.gitStatus(viewerContextId, cwd),
        exact: true,
        refetchType: "active",
      })
      await invalidateGitActionQueries(cwd)
      showGitPushSuccessToast({ response })
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Failed to push")
    },
  })

  const gitForcePushMutation = useMutation({
    mutationKey: smithQueryKeys.gitAction(
      viewerContextId,
      agentStore.state.cwd?.trim() || "",
      "force-push"
    ),
    mutationFn: async (cwd: string) =>
      await fetchJson<GitActionResponse>(
        buildRequestUrl("/api/git-push", {
          machineId,
          contextId: viewerContextId,
        }),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cwd, force: true }),
        }
      ),
    onSuccess: async (response, cwd) => {
      await queryClient.invalidateQueries({
        queryKey: smithQueryKeys.gitStatus(viewerContextId, cwd),
        exact: true,
        refetchType: "active",
      })
      await invalidateGitActionQueries(cwd)
      showGitPushSuccessToast({ response, force: true })
    },
    onError: (error) => {
      toast.error(
        error instanceof Error ? error.message : "Failed to force push"
      )
    },
  })

  const { pullChanges, pulling: gitPulling } = useGitPull(
    viewerContextId,
    agentStore.state.cwd?.trim() || ""
  )

  const runGitRemoteAction = async (action: GitRemoteAction) => {
    if (!gitAvailable) return
    const cwd = agentStateRef.current.cwd?.trim() || ""
    if (!cwd) {
      toast.error("Open an agent in a repository before running Git actions.")
      return
    }

    if (
      gitFetching ||
      gitPushMutation.isPending ||
      gitForcePushMutation.isPending ||
      gitPulling
    ) {
      return
    }

    if (action === "pull") {
      if (await pullChanges(cwd)) toast.success("Pulled changes")
      return
    }
    const mutation =
      action === "force-push" ? gitForcePushMutation : gitPushMutation
    await mutation.mutateAsync(cwd).catch(() => {})
  }

  const pushGitChanges = async () => {
    await runGitRemoteAction("push")
  }

  const forcePushGitChanges = async () => {
    await runGitRemoteAction("force-push")
  }

  const pullGitChanges = async () => {
    await runGitRemoteAction("pull")
  }

  const toggleGitPanel = () => {
    if (isMobile) {
      setCurrentTab((tab) => (tab === "git" ? "conversation" : "git"))
      return
    }
    paneAreaRef.current?.toggleSidePanes()
  }

  const showAdjacentTab = (offset: -1 | 1) => {
    const item = paneAreaRef.current?.showAdjacentTab(offset)
    if (item === "conversation") focusPrompt({ byUser: false })
    return item !== undefined
  }

  const moveShownTab = (offset: -1 | 1) =>
    paneAreaRef.current?.moveShownTab(offset) ?? false

  const closeShownTab = () => {
    const item = paneAreaRef.current?.tabToClose()
    if (!item || !closeSidebarTabs([item])) return
    const [pane] = panesByFocus(desktopSidebarStore.state.layout)
    if (pane.shown === "conversation") focusPrompt({ byUser: false })
  }

  const terminalsAvailable = useMachineFeature("native-pty")

  const showTerminal = () => {
    if (isMobile) {
      setCurrentTab("terminal")
      return
    }
    showTerminalTab(desktopSidebarStore)
  }

  useSmithEvent("smith:open-job-terminal", () => {
    if (terminalsAvailable && hasPendingJobTerminal(agentId)) showTerminal()
  })
  const showWaitingJob = React.useEffectEvent(() => {
    if (terminalsAvailable && hasPendingJobTerminal(agentId)) showTerminal()
  })
  React.useEffect(() => {
    showWaitingJob()
  }, [agentId])

  const toggleTerminal = () => {
    if (!terminalsAvailable) {
      toast.info("This machine has no terminals. Update Smith on it.")
      return
    }
    if (isMobile) {
      setCurrentTab((tab) => (tab === "terminal" ? "conversation" : "terminal"))
      return
    }

    toggleTerminalTab(desktopSidebarStore)
  }

  const openRenameDialog = () => {
    const currentState = agentStateRef.current
    if (!currentState.agentFile) return
    renameDialogRef.current?.open({
      path: currentState.agentFile,
      title:
        currentState.agentName || getCurrentAgentTitleFromState(currentState),
      hasGeneratedName: Boolean(currentState.agentName?.trim()),
    })
  }

  const openRenameDialogForEntry = (entry: AgentListEntry) => {
    renameDialogRef.current?.openForEntry(entry)
  }

  const archiveAgents = (
    targets: Array<AgentListEntry>,
    options: { removeWorktree?: boolean } = {}
  ): ArchiveAgentsResult => {
    const { sidebarAgents, sidebarAgentEntriesByKey } =
      sidebarStore.getWorkspaceSnapshot()
    const entries = targets.flatMap((target) => {
      if (!target.path) return []
      const known = sidebarAgentEntriesByKey.get(agentListEntryKey(target))
      return [
        known
          ? {
              ...target,
              ...known,
              streaming: target.streaming || known.streaming,
            }
          : target,
      ]
    })
    if (entries.length === 0) return false

    const working = workingAgents(entries)
    if (working.length > 0) {
      toast.error(workingAgentsMessage(working))
      return false
    }
    const subagents = workingSubagents(entries, sidebarAgents)
    if (options.removeWorktree || subagents.length > 0) {
      deleteDialogRef.current?.open(entries, {
        removeWorktree: options.removeWorktree,
        subagents,
      })
      return "confirm"
    }
    return deleteAgents(entries)
  }

  const openDeleteOldProjectAgentsDialog = (project: string) => {
    deleteOldProjectAgentsDialogRef.current?.open(project)
  }

  const currentAgentListEntry = () => {
    const currentState = agentStateRef.current
    if (!currentState.agentFile) return undefined

    return {
      path: currentState.agentFile,
      id: currentState.agentId,
      cwd: shownFolder(currentState),
      title: getCurrentAgentTitleFromState(currentState),
      name: currentState.agentName,
      modified: currentState.modified,
    } satisfies AgentListEntry
  }

  const archiveCurrentAgent = (options?: { removeWorktree?: boolean }) => {
    const currentEntry = currentAgentListEntry()
    if (!currentEntry || agentStateRef.current.archived) return

    archiveAgents(
      [{ ...currentEntry, streaming: agentStore.state.streaming }],
      options
    )
  }

  const restoreCurrentAgent = () => {
    const currentEntry = currentAgentListEntry()
    if (!currentEntry || !agentStateRef.current.archived) return
    void restoreAgents([currentEntry])
  }

  const openAddProjectDialog = () => {
    addProjectDialogRef.current?.open()
  }

  const openMoveAgentProjectDialogForEntry = (entry: AgentListEntry) => {
    if (!entry.path) return
    moveAgentProjectTargetRef.current = entry
    moveAgentProjectDialogRef.current?.open()
  }

  const openForkDialog = async () => {
    await forkDialogRef.current?.open()
  }

  const openTreeDialog = async () => {
    await treeDialogRef.current?.open()
  }

  const focusAgentSearch = () => {
    openAgentsDialog()
  }

  const focusPrompt = ({ byUser = true } = {}) => {
    if (byUser || isMobile) showConversation()

    if (isMobile && (openMobile || openMobileSettled)) {
      pendingMobileSidebarPromptFocusRef.current = true
      if (openMobile) {
        setOpenMobile(false)
      }
      return
    }

    window.requestAnimationFrame(() => {
      composerPanelRef.current?.focusPrompt({ preventScroll: true })
    })
  }

  const focusModelSelector = () => {
    showConversation()
    composerPanelRef.current?.openModelPicker()
  }
  const focusPromptRef = useLatestRef(() => focusPrompt({ byUser: false }))
  const promptFocusAfterDialogCloseTimeoutRef = React.useRef<number | null>(
    null
  )

  const hasOpenDialogSurface = () => {
    if (
      addProjectOpenRef.current ||
      authOpenRef.current ||
      commandPaletteOpenRef.current ||
      deleteOldProjectAgentsOpenRef.current ||
      deleteOpenRef.current ||
      forkOpenRef.current ||
      gitCommitOpenRef.current ||
      modelOpenRef.current ||
      renameOpenRef.current ||
      agentsOpenRef.current ||
      settingsOpenRef.current ||
      treeOpenRef.current ||
      uiRequestOpenRef.current
    ) {
      return true
    }

    if (typeof document === "undefined") return false

    return Boolean(
      document.querySelector(
        '[data-slot="dialog-content"][data-open], [data-slot="drawer-content"][data-state="open"]'
      )
    )
  }

  const focusPromptAfterDialog = React.useEffectEvent(() => {
    if (isMobile && appUiStore.state.currentTab !== "conversation") return
    focusPromptRef.current()
  })
  React.useEffect(() => {
    const handleDialogClosed = () => {
      if (promptFocusAfterDialogCloseTimeoutRef.current !== null) {
        window.clearTimeout(promptFocusAfterDialogCloseTimeoutRef.current)
      }

      promptFocusAfterDialogCloseTimeoutRef.current = window.setTimeout(() => {
        promptFocusAfterDialogCloseTimeoutRef.current = null
        if (hasOpenDialogSurface()) return

        focusPromptAfterDialog()
      }, 0)
    }

    window.addEventListener("smith:dialog-closed", handleDialogClosed)

    return () => {
      window.removeEventListener("smith:dialog-closed", handleDialogClosed)
      if (promptFocusAfterDialogCloseTimeoutRef.current !== null) {
        window.clearTimeout(promptFocusAfterDialogCloseTimeoutRef.current)
        promptFocusAfterDialogCloseTimeoutRef.current = null
      }
    }
  }, [focusPromptRef])
  const promptFocusRequestRef = React.useRef({
    agentId: "",
    nonce: 0,
  })
  const promptFocusRequestTimeoutRef = React.useRef<number | null>(null)
  const lastAutoFocusedAgentKeyRef = React.useRef<string | null>(null)

  const schedulePromptFocusRequest = () => {
    if (promptFocusRequestTimeoutRef.current !== null) {
      window.clearTimeout(promptFocusRequestTimeoutRef.current)
    }

    promptFocusRequestTimeoutRef.current = window.setTimeout(() => {
      promptFocusRequestTimeoutRef.current = null
      if (hasOpenDialogSurface()) return

      focusPromptRef.current()
    }, 50)
  }

  React.useEffect(() => {
    return () => {
      if (promptFocusRequestTimeoutRef.current !== null) {
        window.clearTimeout(promptFocusRequestTimeoutRef.current)
        promptFocusRequestTimeoutRef.current = null
      }
    }
  }, [])

  React.useEffect(() => {
    if (
      !pendingMobileSidebarPromptFocusRef.current ||
      openMobile ||
      openMobileSettled
    ) {
      return
    }

    pendingMobileSidebarPromptFocusRef.current = false
    const timeoutId = window.setTimeout(() => {
      focusPromptRef.current()
    }, 0)

    return () => {
      window.clearTimeout(timeoutId)
    }
  }, [focusPromptRef, openMobile, openMobileSettled])

  React.useEffect(() => {
    if (isAgentViewLoading || hasOpenDialogSurface()) return

    const agentFocusKey = agentState.agentKey || agentState.agentId || "draft"
    if (lastAutoFocusedAgentKeyRef.current === agentFocusKey) return

    lastAutoFocusedAgentKeyRef.current = agentFocusKey
    focusPromptRef.current()
  }, [
    focusPromptRef,
    isAgentViewLoading,
    agentState.agentId,
    agentState.agentKey,
  ])

  React.useEffect(() => {
    const promptFocusRequest = promptFocusRequestRef.current
    if (
      !promptFocusRequest.nonce ||
      isAgentViewLoading ||
      hasOpenDialogSurface()
    ) {
      return
    }
    if (
      promptFocusRequest.agentId &&
      agentState.agentId !== promptFocusRequest.agentId
    ) {
      return
    }

    schedulePromptFocusRequest()
  }, [isAgentViewLoading, agentState.agentId])

  const handleAgentDoneSoundEnabledChange = (enabled: boolean) => {
    setAgentDoneSoundEnabled(enabled)
    safeLocalStorageSetItem(
      AGENT_DONE_SOUND_ENABLED_STORAGE_KEY,
      enabled ? "1" : "0"
    )

    if (enabled) {
      void primeSounds()
    }
  }

  const handleAgentDoneDesktopNotificationsEnabledChange = async (
    enabled: boolean
  ) => {
    setAgentDoneDesktopNotificationsEnabled(enabled)
    safeLocalStorageSetItem(
      AGENT_DONE_DESKTOP_NOTIFICATIONS_ENABLED_STORAGE_KEY,
      enabled ? "1" : "0"
    )

    if (!enabled) {
      return
    }

    const permission = await requestDesktopNotificationPermission()
    setDesktopNotificationPermission(permission)

    if (permission === "denied") {
      toast.info(
        "Allow notifications for this site in your browser to receive desktop alerts."
      )
    } else if (permission === "unsupported") {
      toast.error("Desktop notifications are unavailable in this browser.")
    }
  }

  const syncSidebarSelectionForAgent = (
    nextAgentId?: string,
    options?: SelectAgentNavigationOptions
  ) => {
    const nextKey = nextAgentId
      ? findSidebarAgentSelectionKey(
          sidebarStore.state.derived.sidebarAgentEntriesByKey,
          {
            agentId: nextAgentId,
            agentPath: options?.agentPath,
          }
        )
      : ""

    sidebarStore.setSelectedSidebarAgentKeys((current) => {
      if (!nextKey) return current.length === 0 ? current : []
      return sameStringArray(current, [nextKey]) ? current : [nextKey]
    })
    sidebarStore.setSidebarAgentSelectionAnchor((current) =>
      current === nextKey ? current : nextKey
    )
  }

  const handleSelectAgent = (
    nextAgentId?: string,
    options?: SelectAgentNavigationOptions
  ) => {
    setCurrentTab((tab) => (tab === "git" ? "conversation" : tab))
    if (!isMobile && nextAgentId === agentId && !options?.replace)
      showConversation()
    continuedAgentRef.current = options?.replace ? nextAgentId : undefined
    syncSidebarSelectionForAgent(nextAgentId, options)
    publishSidebarActiveAgent({
      draft: !nextAgentId,
      agentId: nextAgentId,
      agentPath: options?.agentPath,
    })

    pendingRouteAgentIdRef.current = nextAgentId
    pendingRouteAgentPathRef.current = options?.agentPath?.trim() || undefined
    if (nextAgentId) {
      promptFocusRequestRef.current = {
        agentId: nextAgentId,
        nonce: promptFocusRequestRef.current.nonce + 1,
      }
    }
    setLoadingAgentId((current) => {
      if (!nextAgentId) {
        return null
      }
      if (
        !agentStateRef.current.draft &&
        agentStateRef.current.agentId === nextAgentId
      ) {
        return current
      }
      return nextAgentId
    })
    onSelectAgent?.(nextAgentId, options)
  }
  const handleSelectAgentRef = useLatestRef(handleSelectAgent)
  const keepPageRef = React.useRef<(startedAgentId: string) => boolean>(
    () => false
  )
  useSmithEvent(
    "smith:sidebar-state",
    ({ machineId: changedMachine, changed }) => {
      if (changedMachine !== machineId) return
      if (changed.includes("projects")) {
        sidebarStore.setSidebarProjects(
          normalizeStoredProjectList(
            readStoredSidebarProjects(machineId).projects
          )
        )
      }
      if (changed.includes("pinnedAgentKeys")) {
        sidebarStore.setPinnedSidebarAgentKeys(
          readStoredPinnedAgentKeys(machineId)
        )
      }
    }
  )

  useSmithEvent("smith:open-agent", (detail) => {
    handleSelectAgent(detail.agentId)
  })

  const userMessageEdit = useUserMessageEdit({
    viewerContextId,
    agentStateRef,
    setAgentState,
    conversationItemsStore,
    composerPanelRef,
    conversationFrameRef,
    composerTextRef,
    composerSkillRef,
    composerImagesRef,
    replaceComposerDraftRef,
    setComposerImages,
  })

  useAppShellAgentSync({
    viewerContextId,
    agentId,
    draftAgentLoadingOwnerKey,
    bootstrapSidebarProjects:
      sidebarStore.state.state.initialSidebarBootstrapProjects,
    hideToolBlocksRef,
    agentStore,
    agentStateRef,
    composerTextRef,
    composerSkillRef,
    replaceComposerDraftRef,
    handleSelectAgentRef,
    keepPageRef,
    pendingRouteAgentIdRef,
    pendingRouteAgentPathRef,
    setAgentState,
    setConversationItems,
    setWorkingState,
    setCompactRunningState,
    setComposerContextUsage,
    setComposerStreaming,
    setAgentsEvent: sidebarStore.setAgentsEvent,
    setAgentDoneEvents,
    applySidebarAgentStatusRef,
    bindOptimisticSidebarAgentRef,
    setComposerImages,
    setPendingMessages: setServerPendingMessages,
    pendingUiRequestHandlerRef,
    dismissUiRequestRef,
    lastSyncedEditorTextRef,
    pendingEdits: userMessageEdit.pendingEdits,
  })

  const agentProject = (agentState.project ?? agentState.cwd)?.trim()

  React.useEffect(() => {
    if (!agentProject) return
    machineLocalStorageSetItem(
      machineId,
      DRAFT_PROJECT_STORAGE_KEY,
      agentProject
    )
    setStoredDraftProject(agentProject)
  }, [agentProject])

  React.useEffect(() => {
    const nextProject = agentProject
    const nextAgentId = agentState.agentId?.trim()
    if (
      !agentId ||
      !nextAgentId ||
      agentState.draft ||
      !nextProject ||
      isNoProject(nextProject)
    ) {
      return
    }
    if (nextAgentId !== agentId) return

    const autoAddKey = `${nextAgentId}\n${nextProject}`
    if (autoAddedAgentProjectKeysRef.current.has(autoAddKey)) return
    autoAddedAgentProjectKeysRef.current.add(autoAddKey)

    sidebarStore.setSidebarProjects((current) => {
      const normalizedCurrent = normalizeStoredProjectList(current)
      if (normalizedCurrent.includes(nextProject)) return current

      const nextProjects = normalizeStoredProjectList([
        nextProject,
        ...normalizedCurrent,
      ])
      machineLocalStorageSetItem(
        machineId,
        SIDEBAR_PROJECTS_STORAGE_KEY,
        JSON.stringify(nextProjects)
      )
      return nextProjects
    })
  }, [
    agentProject,
    agentId,
    agentState.draft,
    agentState.agentId,
    sidebarStore,
  ])

  const defaultNewAgentProject = startProject({
    agentProject,
    sidebarProjects: baseSidebarProjects,
    storedProject: storedDraftProject,
    canHaveNoProject: offersNoProject,
  })
  const newAgentProjectOptions = Array.from(
    new Set(
      [agentProject, storedDraftProject, ...baseSidebarProjects]
        .map((path) => (path ?? "").trim())
        .filter(Boolean)
    )
  )

  const knownProjects = normalizeStoredProjectList([
    ...baseSidebarProjects,
    ...agentsEventProjects,
    shownFolder(agentState) || "",
    storedDraftProject,
    ...Array.from(projectStateByPath.keys()),
    ...Object.values(projectIndexes).flatMap((entries) =>
      entries.map((entry) => entry.cwd || "")
    ),
  ])

  const agentsDialogProject =
    shownFolder(agentState)?.trim() ||
    (baseSidebarProjects.length > 0
      ? (baseSidebarProjects[0] ?? "")
      : storedDraftProject) ||
    defaultNewAgentProject

  const rememberRecentProject = (project: string) => {
    const normalizedProject = project.trim()
    if (!normalizedProject || isNoProject(normalizedProject)) return

    setRecentProjects((current) => {
      const next = normalizeStoredProjectList([
        normalizedProject,
        ...current,
      ]).slice(0, RECENT_PROJECTS_LIMIT)
      machineLocalStorageSetItem(
        machineId,
        RECENT_PROJECTS_STORAGE_KEY,
        JSON.stringify(next)
      )
      return next
    })
  }

  const prefetchProjectAgentsIndex = (_project: string) => {}

  const addOptimisticSidebarAgent = (options?: {
    id?: string
    cwd?: string
    lastMessagePreview?: string
  }) => {
    const currentState = agentStateRef.current
    const optimisticId = (
      options?.id ||
      currentState.agentKey ||
      `optimistic:${promptDraftKey(currentState)}`
    ).trim()
    const cwd = (
      options?.cwd ||
      shownFolder(currentState) ||
      defaultNewAgentProject
    ).trim()
    if (!optimisticId || !cwd) return undefined

    const modified = new Date().toISOString()
    const entry = {
      id: optimisticId,
      cwd,
      title:
        shownProject.isStart && offersMainAgent
          ? formatFolderName(cwd)
          : "New agent",
      modified,
      lastUserMessageAt: modified,
      lastMessageAt: modified,
      ...(options?.lastMessagePreview
        ? { lastMessagePreview: options.lastMessagePreview }
        : {}),
      streaming: true,
      unread: false,
      optimistic: true,
    } satisfies AgentListEntry
    const entryKey = agentListEntryKey(entry)

    sidebarStore.setSidebarProjects((current) => {
      const normalizedCurrent = normalizeStoredProjectList(current)
      if (isNoProject(cwd) || normalizedCurrent.includes(cwd)) return current

      const nextProjects = normalizeStoredProjectList([
        cwd,
        ...normalizedCurrent,
      ])
      machineLocalStorageSetItem(
        machineId,
        SIDEBAR_PROJECTS_STORAGE_KEY,
        JSON.stringify(nextProjects)
      )
      return nextProjects
    })
    const optimisticEntry = {
      ...entry,
      id: optimisticId,
      cwd,
    }
    sidebarStore.setProjectIndexDataByPath((current) =>
      upsertOptimisticSidebarAgentEntry(current, optimisticEntry)
    )
    sidebarStore.setAgentsEvent((current) =>
      current?.projectIndexes?.[cwd]
        ? {
            ...current,
            projectIndexes: upsertOptimisticSidebarAgentEntry(
              current.projectIndexes || {},
              optimisticEntry
            ),
          }
        : current
    )
    if (entryKey) {
      sidebarStore.setSelectedSidebarAgentKeys((current) =>
        sameStringArray(current, [entryKey]) ? current : [entryKey]
      )
      sidebarStore.setSidebarAgentSelectionAnchor((current) =>
        current === entryKey ? current : entryKey
      )
    }

    return optimisticId
  }

  const removeOptimisticSidebarAgent = (optimisticId: string | undefined) => {
    const targetId = optimisticId?.trim() || ""
    if (!targetId) return

    const entryKey = agentListEntryKey({ id: targetId })
    sidebarStore.setProjectIndexDataByPath((current) =>
      removeOptimisticSidebarAgentEntry(current, targetId)
    )
    sidebarStore.setAgentsEvent((current) =>
      current?.projectIndexes
        ? {
            ...current,
            projectIndexes: removeOptimisticSidebarAgentEntry(
              current.projectIndexes,
              targetId
            ),
          }
        : current
    )
    if (entryKey) {
      sidebarStore.setSelectedSidebarAgentKeys((current) =>
        current.filter((key) => key !== entryKey)
      )
      sidebarStore.setSidebarAgentSelectionAnchor((current) =>
        current === entryKey ? "" : current
      )
    }
  }

  const bindOptimisticSidebarAgent = (
    optimisticId: string | undefined,
    agent: { agentId?: string; agentPath?: string }
  ) => {
    const targetId = optimisticId?.trim() || ""
    if (!targetId || !agent.agentId) return

    sidebarStore.setProjectIndexDataByPath((current) =>
      bindOptimisticSidebarAgentEntryById(current, targetId, agent)
    )
    sidebarStore.setAgentsEvent((current) => {
      if (!current?.projectIndexes) return current
      const projectIndexes = bindOptimisticSidebarAgentEntryById(
        current.projectIndexes,
        targetId,
        agent
      )
      return projectIndexes === current.projectIndexes
        ? current
        : { ...current, projectIndexes }
    })

    const previousKey = agentListEntryKey({ id: targetId })
    const nextKey = agentListEntryKey({
      id: agent.agentId,
      path: agent.agentPath,
    })
    if (!previousKey || !nextKey) return
    sidebarStore.setSelectedSidebarAgentKeys((current) =>
      current.includes(previousKey)
        ? current.map((key) => (key === previousKey ? nextKey : key))
        : current
    )
    sidebarStore.setSidebarAgentSelectionAnchor((current) =>
      current === previousKey ? nextKey : current
    )
  }

  const updateOptimisticSidebarAgentPreview = (options: {
    preview: string
    optimisticSidebarAgentId?: string
  }) => {
    const preview = options.preview.trim()
    if (!preview) return

    const currentState = agentStateRef.current
    const modified = new Date().toISOString()
    const agentId =
      options.optimisticSidebarAgentId ||
      currentState.agentId ||
      currentState.agentKey
    const agentPath = currentState.agentFile

    const previewUpdate = {
      ...(agentId ? { agentId } : {}),
      ...(agentPath ? { agentPath } : {}),
      preview,
      modified,
    }

    sidebarStore.setProjectIndexDataByPath((current) =>
      updateOptimisticSidebarAgentPreviewEntry(current, previewUpdate)
    )
    sidebarStore.setAgentsEvent((current) => {
      if (!current?.projectIndexes) return current
      const projectIndexes = updateOptimisticSidebarAgentPreviewEntry(
        current.projectIndexes,
        previewUpdate
      )
      return projectIndexes === current.projectIndexes
        ? current
        : { ...current, projectIndexes }
    })
  }

  const clearSelectedSidebarSelection = () => {
    sidebarStore.setSelectedSidebarAgentKeys((current) =>
      current.length === 0 ? current : []
    )
    sidebarStore.setSidebarAgentSelectionAnchor((current) =>
      current ? "" : current
    )
  }

  const awaitingFirstTurn = awaitingFirstTurnStore.state
  const isSubmitting = isSubmittingStore.state
  const pendingDraftPrompt = pendingDraftPromptStore.state
  const pendingDraftFollowUps = pendingDraftFollowUpsStore.state
  const pendingMessages = pendingMessagesStore.state

  const {
    abortAgent,
    addProjectPath,
    resolveProjectDirectory,
    createAgent: requestCreateAgent,
    answerWithPending,
    holdPendingQueue,
    pendingQueueTarget,
    savePendingQueue,
    setEditsQueue,
    startPendingQueue,
    submitPrompt,
  } = useAppShellPromptMutations({
    viewerContextId,
    activeAgentId,
    defaultNewAgentProject,
    startsMainAgent: shownProject.isStart && offersMainAgent,
    agentStore,
    agentStateRef,
    draftAgentLoadingOwnerKey,
    pendingDraftPrompt,
    pendingDraftFollowUps,
    awaitingFirstTurn,
    pendingMessages,
    composerLineCommentsRef,
    composerImagesRef,
    composerTextRef,
    composerSkillRef,
    replaceComposerDraft,
    lastSyncedEditorTextRef,
    rememberRecentProject,
    prefetchProjectAgentsIndex,
    addOptimisticUserMessage,
    removeOptimisticUserMessage,
    addOptimisticSidebarAgent,
    removeOptimisticSidebarAgent,
    bindOptimisticSidebarAgent,
    updateOptimisticSidebarAgentPreview,
    setSidebarProjects: sidebarStore.setSidebarProjects,
    setStoredDraftProject,
    setDraftAgentLoadingOwnerKey,
    setPendingDraftPrompt,
    setPendingDraftFollowUps,
    setPendingMessages,
    pendingQueueSaveCountRef,
    setAwaitingFirstTurn,
    setIsSubmitting,
    setComposerLineComments,
    setComposerImages,
  })

  const switchEmptyDraftProject = (project: string) => {
    const nextProject = project.trim()
    if (!nextProject) return

    const previousState = agentStateRef.current
    if (!previousState.draft || previousState.items.length > 0) return

    const promptText = serializeComposerDraft({
      text: composerTextRef.current,
      skillName: composerSkillRef.current,
    })
    void createAgent(nextProject)
    rememberStoredPromptDraft(machineId, agentStateRef.current, promptText)
  }

  const moveDraftToMachine = (targetMachine: string, project: string) => {
    const text = serializeComposerDraft({
      text: composerTextRef.current,
      skillName: composerSkillRef.current,
    })
    const images = composerImagesRef.current
    replaceComposerDraft("", agentStateRef.current, { forceSync: true })
    setComposerImages([])
    openMachine(targetMachine, {
      action: {
        type: "new-agent",
        project,
        draft: text || images.length > 0 ? { text, images } : undefined,
      },
    })
  }

  const openProject = (project: string) => {
    const main = mainAgentOf(machineId, project)
    if (main) handleSelectAgent(main.id, { agentPath: main.path })
    else void createAgent(project, { view: "start" })
    showConversation()
  }

  const choosesProjectForDraft = () =>
    Boolean(agentStateRef.current.draft) &&
    (view === undefined || overviewComposer.state().isOpen)

  const openProjectOnMachine = (targetMachine: string, project: string) => {
    if (choosesProjectForDraft()) {
      moveDraftToMachine(targetMachine, project)
      return
    }
    const main = mainAgentOf(targetMachine, project)
    openMachine(
      targetMachine,
      main?.id
        ? { agentId: main.id }
        : { action: { type: "open-project", project } }
    )
  }

  const addProjectPathForDialog = async (
    path: string,
    options?: ProjectPathOptions
  ) => {
    const result = await addProjectPath(path, options)
    if (typeof result === "string") {
      if (choosesProjectForDraft()) switchEmptyDraftProject(result)
      else openProject(result)
    }
    return result
  }

  const startDraft = async (
    cwdOverride?: string,
    options?: CreateAgentOptions
  ) => {
    const previousState = agentStateRef.current
    const nextCwd = resolveNewAgentCwd({
      cwdOverride,
      defaultProject: defaultNewAgentProject,
      currentCwd: shownFolder(previousState),
    })
    const ownerKey = promptDraftKey({ cwd: nextCwd })
    const optimisticAgentKey = `optimistic:${ownerKey}`
    const shouldCloseMobileSidebar =
      Boolean(options?.closeMobileSidebar) && isMobile && openMobile

    const createAgentPromise = requestCreateAgent(nextCwd)

    handleSelectAgent(undefined, pageOptions(options))
    clearSelectedSidebarSelection()
    setAwaitingFirstTurn(false)
    setPendingMessages((current) => (current.length === 0 ? current : []))
    const nextState = createOptimisticDraftAgentState({
      previous: previousState,
      cwd: nextCwd,
      ownerKey,
    })
    agentStateRef.current = nextState
    conversationItemsStore.setItems(nextState.items)
    setAgentState(nextState)

    if (shouldCloseMobileSidebar) {
      pendingMobileSidebarPromptFocusRef.current = true
      setOpenMobile(false)
    } else {
      focusPrompt()
    }

    const created = await createAgentPromise
    if (created) {
      return
    }

    if (agentStateRef.current.agentKey !== optimisticAgentKey) {
      return
    }

    agentStateRef.current = previousState
    conversationItemsStore.setItems(previousState.items)
    setAgentState(previousState)
  }

  const openDraftInOverview = async (
    cwdOverride?: string,
    options?: CreateAgentOptions
  ) => {
    const { draft, cwd } = agentStateRef.current
    const hasDraft = draft && (!cwdOverride || cwdOverride === cwd)
    const movesText = draft && overviewComposer.state().isOpen
    const text = serializeComposerDraft({
      text: composerTextRef.current,
      skillName: composerSkillRef.current,
    })
    const images = composerImagesRef.current
    const started = hasDraft
      ? undefined
      : startDraft(cwdOverride, { ...options, view: "overview" })
    if (hasDraft) replaceComposerDraft(text, undefined, { forceSync: true })
    else {
      const target = agentStateRef.current
      const stored = readStoredPromptDraft(machineId, target) ?? ""
      if (movesText) rememberStoredPromptDraft(machineId, { cwd }, "")
      replaceComposerDraft(
        movesText ? [stored, text].filter(Boolean).join("\n\n") : stored,
        target,
        { forceSync: true }
      )
      setComposerImages(movesText ? images : [])
    }
    showConversation()
    if (options?.closeMobileSidebar && isMobile) setOpenMobile(false)
    overviewComposer.open(shownFolder(agentStateRef.current))
    await started
  }

  const createAgent = async (
    cwdOverride?: string,
    options?: CreateAgentOptions
  ) => {
    const start =
      overviewComposer.isOverviewShown() && !options?.view
        ? openDraftInOverview
        : startDraft
    await start(cwdOverride, options)
  }

  React.useLayoutEffect(() => {
    keepPageRef.current = (startedAgentId) => {
      if (view === "projects") {
        void startDraft(undefined, { view, replace: true })
        return true
      }
      if (!overviewComposer.isOverviewShown()) return false
      const { launch } = overviewComposer.state()
      overviewComposer.setLaunchedAgent(machineId, startedAgentId)
      void startDraft(launch?.project, { view: "overview", replace: true })
      return true
    }
  })

  const submitComposerPrompt = async (
    streamingBehavior?: StreamingBehavior
  ) => {
    const { draft, project, cwd } = agentStateRef.current
    const title =
      composerTextRef.current.trim() || composerSkillRef.current || "New agent"
    const hasPrompt =
      Boolean(composerTextRef.current.trim() || composerSkillRef.current) ||
      composerImagesRef.current.length > 0 ||
      composerLineCommentsRef.current.length > 0
    if (!draft || !hasPrompt || !overviewComposer.state().isOpen)
      return await submitPrompt(streamingBehavior)
    overviewComposer.launch({
      machineId,
      project: project || cwd || defaultNewAgentProject,
      title,
    })
    const isSent = await submitPrompt(streamingBehavior)
    if (!isSent) overviewComposer.returnLaunch()
    return isSent
  }

  useSmithEvent("smith:discard-draft", (discarded) => {
    const { draft, cwd } = agentStateRef.current
    if (discarded.machineId !== machineId || !draft) return
    if (cwd !== discarded.project) return
    replaceComposerDraft("", agentStateRef.current, { forceSync: true })
    setComposerImages([])
  })

  const addToComposer = (
    text: string,
    images: Array<PromptImage>,
    gap = "\n\n"
  ) => {
    const current = composerTextRef.current
    const separator = !current || !text || /\s$/.test(current) ? "" : gap
    replaceComposerDraftRef.current(
      serializeComposerDraft({
        text: `${current}${separator}${text}`,
        skillName: composerSkillRef.current,
      }),
      undefined,
      { forceSync: true }
    )
    if (images.length > 0) {
      setComposerImages((shown) => [...shown, ...images].slice(0, 8))
    }
  }

  const openPage = (page: { view: WindowView; replace?: boolean }) => {
    if (agentStateRef.current.draft && !agentId && !page.replace)
      onSelectAgent?.(undefined, page)
    else void createAgent(undefined, page)
  }

  const runMachineAction = React.useEffectEvent((action: MachineAction) => {
    switch (action.type) {
      case "open-overview":
        openPage({ view: "overview", replace: action.replace })
        return
      case "open-projects":
        openPage({ view: "projects" })
        return
      case "open-project":
        openProject(action.project)
        return
      case "add-project":
        addProjectDialogRef.current?.open()
        return
      case "open-settings":
        settingsDialogRef.current?.open()
        return
      case "open-commands":
        openCommandPalette()
        return
      case "open-terminal":
        if (!terminalsAvailable) {
          toast.info("This machine has no terminals. Update Smith on it.")
          return
        }
        showTerminal()
        return
      case "open-job-terminal":
        if (!terminalsAvailable) {
          toast.info("This machine has no terminals. Update Smith on it.")
          return
        }
        openJobTerminal(action.jobId)
        showTerminal()
        return
      case "open-resources":
        emitSmithEvent("smith:open-resources", {})
        return
      case "open-archived-agents":
        emitSmithEvent("smith:open-archived-agents", {})
        return
      case "insert-prompt": {
        addToComposer(action.text, [])
        showConversation()
        composerPanelRef.current?.focusPrompt({ preventScroll: true })
        return
      }
      case "new-agent":
        showConversation()
        break
    }
    const { draft } = action
    void createAgent(action.project).then(() => {
      if (!draft) return
      replaceComposerDraftRef.current(draft.text, agentStateRef.current, {
        forceSync: true,
      })
      if (draft.images.length > 0) setComposerImages(draft.images)
    })
  })
  React.useEffect(() => {
    if (!viewerContextId) return
    const run = () => {
      for (const action of takeMachineActions(machineId))
        runMachineAction(action)
    }
    run()
    return onMachineAction(machineId, run)
  }, [machineId, viewerContextId])

  const createLineCommentId = () => {
    if (
      typeof crypto !== "undefined" &&
      typeof crypto.randomUUID === "function"
    ) {
      return `diff-comment:${crypto.randomUUID()}`
    }

    return `diff-comment:${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 10)}`
  }

  const addComposerDiffLineComment = (
    comment: Omit<ComposerDiffLineComment, "cwd" | "id">
  ) => {
    const text = comment.text.trim()
    const cwd = agentStateRef.current.cwd?.trim() || ""
    if (!text || !cwd) return

    setComposerLineComments((current) => [
      ...current,
      {
        ...comment,
        id: createLineCommentId(),
        cwd,
        text,
      },
    ])
    composerPanelRef.current?.focusPrompt({ preventScroll: true })
  }

  const uploadComposerFiles = async (files: Array<File>) => {
    const results = await Promise.allSettled(
      files.map(async (file) => {
        const response = await fetchJson<{ ok: true; path: string }>(
          buildRequestUrl("/api/upload", {
            machineId,
            contextId: viewerContextId,
            searchParams: { name: file.name },
          }),
          {
            method: "POST",
            headers: { "content-type": "application/octet-stream" },
            body: file,
          }
        )
        return response.path
      })
    )
    const paths = results.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : []
    )
    results.forEach((result, index) => {
      if (result.status === "rejected")
        toast.error(`Could not attach ${files[index]?.name ?? "the file"}`, {
          description:
            result.reason instanceof Error
              ? result.reason.message
              : String(result.reason),
        })
    })
    if (paths.length === 0) return
    const current = composerTextRef.current
    const separator = !current || /\s$/.test(current) ? "" : "\n"
    replaceComposerDraft(
      serializeComposerDraft({
        text: `${current}${separator}${paths.join("\n")}\n`,
        skillName: composerSkillRef.current,
      }),
      undefined,
      { forceSync: true }
    )
    composerPanelRef.current?.focusPrompt({ preventScroll: true })
  }

  const onPickImages = async (files: FileList | Array<File> | null) => {
    if (!files || files.length === 0) return
    const all = Array.from(files)
    const imageFiles = all.filter(isInlineImageFile)
    const otherFiles = all.filter((file) => !isInlineImageFile(file))

    const upload =
      otherFiles.length > 0 ? uploadComposerFiles(otherFiles) : undefined
    if (imageFiles.length > 0) {
      const nextImages = await Promise.all(
        imageFiles.slice(0, 8).map((file) => readFileAsPromptImage(file))
      )
      setComposerImages((current) => [...current, ...nextImages].slice(0, 8))
    }
    await upload
  }

  const composerDraftSeed = composerDraftSeedStore.state
  const composerImages = composerImagesStore.state
  const pendingDraftFollowUpMessages = pendingDraftFollowUps.map(
    (message, index) => ({
      pendingId: pendingDraftFollowUpId(message, index),
      text: message.message,
      images: message.images,
      streamingBehavior: message.streamingBehavior,
    })
  )
  const currentPendingMessages =
    pendingDraftFollowUpMessages.length > 0 || pendingMessages.length > 0
      ? [...pendingDraftFollowUpMessages, ...pendingMessages]
      : EMPTY_COMPOSER_PENDING_MESSAGES
  const composerDisabled = isAgentViewLoading
  const displayedLineComments = composerDisabled
    ? EMPTY_COMPOSER_LINE_COMMENTS
    : composerLineComments
  const displayedDiffLineComments = displayedLineComments.filter(
    isComposerDiffLineComment
  )
  const displayedFileLineComments = displayedLineComments.filter(
    isComposerFileLineComment
  )
  const fileLineComments: FileLineCommentsValue = {
    comments: displayedFileLineComments,
    add: (comment) => {
      const text = comment.text.trim()
      if (!text || !comment.cwd) return
      setComposerLineComments((current) => [
        ...current,
        { ...comment, kind: "file", id: createLineCommentId(), text },
      ])
      composerPanelRef.current?.focusPrompt({ preventScroll: true })
    },
    remove: (id) => {
      setComposerLineComments((current) =>
        current.filter((comment) => comment.id !== id)
      )
    },
  }
  const displayedPendingMessages = composerDisabled
    ? EMPTY_COMPOSER_PENDING_MESSAGES
    : currentPendingMessages
  const displayedComposerImages = composerDisabled
    ? EMPTY_COMPOSER_IMAGES
    : composerImages
  const displayedComposerText = composerDisabled ? "" : composerDraftSeed.text
  const displayedComposerSkill = composerDisabled
    ? undefined
    : composerDraftSeed.skillName

  const savePendingDraftFollowUps = (
    rows: Array<PendingQueueSaveRow>
  ): Array<PendingQueueSaveRow> => {
    if (pendingDraftFollowUps.length === 0) return rows

    const drafts = new Map(
      pendingDraftFollowUps.map((message, index) => [
        pendingDraftFollowUpId(message, index),
        message,
      ])
    )
    const draftRows = rows.filter((row) => drafts.has(row.pendingId))

    setPendingDraftFollowUps(
      draftRows.map((row) => {
        return {
          ...drafts.get(row.pendingId),
          message: row.text,
          images: row.images,
          streamingBehavior: row.streamingBehavior,
        }
      })
    )
    return rows.filter((row) => !draftRows.includes(row))
  }

  const setCompactWorkingState = (running: boolean) => {
    setCompactRunningState(running)
    if (running) {
      setStoreState(workingStateStore, {
        label: COMPACT_WORKING_LABEL,
        cancelable: true,
      })
      return
    }

    if (compactAbortRequestedRef.current) {
      compactAbortRequestedRef.current = false
      setStoreState(workingStateStore, {
        label: COMPACT_CANCELLED_LABEL,
        error: true,
      })
      return
    }

    if (workingStateStore.state?.label === COMPACT_WORKING_LABEL) {
      setStoreState(workingStateStore, null)
    }
  }

  const isCompactAbortRequested = () => compactAbortRequestedRef.current

  const {
    cycleThinkingLevel,
    deleteAgents,
    moveAgentPath,
    refreshModels,
    renameAgentPath,
    restoreAgents,
    runClone,
    runCompact,
    setModel,
    setThinkingBlocksHidden,
    setThinkingLevel,
    toggleHideThinking,
  } = useAppShellAgentMutations({
    viewerContextId,
    activeAgentId,
    agentStateRef,
    setAgentState,
    getProjectIndexDataByPath: () =>
      sidebarStore.state.state.projectIndexDataByPath,
    setProjectIndexDataByPath: sidebarStore.setProjectIndexDataByPath,
    getAgentsEvent: () => sidebarStore.state.state.agentsEvent,
    setAgentsEvent: sidebarStore.setAgentsEvent,
    getSidebarSelection: () => {
      const sidebarState = sidebarStore.state.state
      return {
        selectedSidebarAgentKeys: sidebarState.selectedSidebarAgentKeys,
        sidebarAgentSelectionAnchor: sidebarState.sidebarAgentSelectionAnchor,
      }
    },
    optimisticallyClearActiveDeletedAgent: (targetPath) => {
      const previousState = agentStateRef.current
      if (previousState.agentFile !== targetPath) return undefined

      const ownerKey = `delete:${targetPath}`
      const optimisticAgentKey = `optimistic:${ownerKey}`
      handleSelectAgent(undefined, { replace: true })
      const nextState = createOptimisticDraftAgentState({
        previous: previousState,
        cwd: shownFolder(previousState),
        ownerKey,
      })
      agentStateRef.current = nextState
      conversationItemsStore.setItems(nextState.items)
      setAgentState(nextState)

      return () => {
        if (agentStateRef.current.agentKey !== optimisticAgentKey) return
        if (previousState.agentId) {
          handleSelectAgent(previousState.agentId, {
            replace: true,
            agentPath: previousState.agentFile,
          })
        }
        agentStateRef.current = previousState
        conversationItemsStore.setItems(previousState.items)
        setAgentState(previousState)
      }
    },
    reopenAgent: (agentId, agentPath) => {
      handleSelectAgentRef.current(agentId, { agentPath })
    },
    setSelectedSidebarAgentKeys: sidebarStore.setSelectedSidebarAgentKeys,
    setSidebarAgentSelectionAnchor: sidebarStore.setSidebarAgentSelectionAnchor,
    setPinnedSidebarAgentKeys: sidebarStore.setPinnedSidebarAgentKeys,
    setCompactWorkingState,
    isCompactAbortRequested,
  })

  const moveAgentToProject = async (entry: AgentListEntry, project: string) => {
    const moved = await moveAgentPath(entry, project)
    if (moved) {
      rememberRecentProject(project)
    }
    return moved
  }

  const setAgentUnread = async (entry: AgentListEntry, unread: boolean) => {
    if (!viewerContextId || !entry.path) return false

    const targetPath = entry.path
    const previousUnread = Boolean(entry.unread)
    const nextUnread = Boolean(unread)

    const applyUnread = (value: boolean) => {
      sidebarStore.setSidebarAgentStatusByKey((current) =>
        mergeSidebarAgentStatusMap(current, {
          type: "agent_status",
          agentId: entry.id,
          agentPath: targetPath,
          unread: value,
        })
      )
    }

    applyUnread(nextUnread)

    const settled = await settle(
      fetchJson<Extract<AgentReadStateResponse, { ok: true }>>(
        buildRequestUrl("/api/agent/read-state", {
          machineId,
          contextId: viewerContextId,
          agentId: activeAgentId,
        }),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ path: targetPath, unread: nextUnread }),
        }
      )
    )
    if (!settled.ok) {
      const error = settled.error
      applyUnread(previousUnread)
      toast.error(
        error instanceof Error
          ? error.message
          : "Failed to update agent read state"
      )
      return false
    }
    await queryClient.invalidateQueries({
      queryKey: ["smith", "project-agents-index", viewerContextId],
      refetchType: "active",
    })
    toast.success(nextUnread ? "Marked agent unread" : "Marked agent read")
    return true
  }

  const markAgentsRead = async (
    entries: Array<AgentListEntry>,
    { quiet = false } = {}
  ) => {
    if (!viewerContextId) return false

    const targets = entries.filter((entry) => entry.path && entry.unread)
    if (targets.length === 0) return true

    const applyUnread = (target: AgentListEntry, value: boolean) => {
      sidebarStore.setSidebarAgentStatusByKey((current) =>
        mergeSidebarAgentStatusMap(current, {
          type: "agent_status",
          agentId: target.id,
          agentPath: target.path,
          unread: value,
        })
      )
    }

    for (const target of targets) applyUnread(target, false)

    const results = await Promise.allSettled(
      targets.map((target) =>
        fetchJson<Extract<AgentReadStateResponse, { ok: true }>>(
          buildRequestUrl("/api/agent/read-state", {
            machineId,
            contextId: viewerContextId,
            agentId: activeAgentId,
          }),
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ path: target.path, unread: false }),
          }
        )
      )
    )

    let failed = 0
    results.forEach((result, index) => {
      if (result.status === "fulfilled") return
      failed += 1
      applyUnread(targets[index], true)
    })

    await queryClient.invalidateQueries({
      queryKey: ["smith", "project-agents-index", viewerContextId],
      refetchType: "active",
    })

    if (failed > 0) {
      toast.error(`Failed to mark ${failed} of ${targets.length} agents read`)
      return false
    }
    if (quiet) return true
    toast.success(
      targets.length === 1
        ? "Marked 1 agent read"
        : `Marked ${targets.length} agents read`
    )
    return true
  }

  const moveAgentProjectTargetToPath = async (
    project: string,
    options?: ProjectPathOptions
  ) => {
    const target = moveAgentProjectTargetRef.current
    if (!target) return false

    let nextProject = project
    if (options?.create) {
      const created = await settle(resolveProjectDirectory(project, options))
      if (!created.ok) {
        toast.error(
          created.error instanceof Error
            ? created.error.message
            : "Failed to create project folder"
        )
        return false
      }
      nextProject = created.value.path
    }

    const moved = await moveAgentToProject(target, nextProject)
    if (moved) {
      moveAgentProjectTargetRef.current = null
    }
    return moved
  }

  const setToolBlocksHidden = (hidden: boolean) => {
    setHideToolBlocks(hidden)
    safeLocalStorageSetItem(HIDE_TOOL_BLOCKS_STORAGE_KEY, hidden ? "1" : "0")
  }

  const toggleHideToolBlocks = () => {
    const currentHidden = displaySettingsRef.current.hideToolBlocks
    setToolBlocksHidden(!currentHidden)
  }

  const setMessagesCentered = (centered: boolean) => {
    setCenterMessages(centered)
    safeLocalStorageSetItem(CENTER_MESSAGES_STORAGE_KEY, centered ? "1" : "0")
  }

  const setAutoScroll = (enabled: boolean) => {
    setAutoScrollEnabled(enabled)
    safeLocalStorageSetItem(
      AUTO_SCROLL_ENABLED_STORAGE_KEY,
      enabled ? "1" : "0"
    )
  }

  const openAuthDialog = (mode: "login" | "logout" = "login") => {
    authDialogRef.current?.open(mode)
  }

  const runBuiltinSlashCommand = async (name: string, args: string) => {
    const trimmedArgs = args.trim()
    const clearComposerDraft = () => {
      replaceComposerDraft("", agentStateRef.current, { forceSync: true })
    }

    switch (name) {
      case "login": {
        if (trimmedArgs) {
          toast.error("/login does not take any arguments yet.")
          return
        }
        clearComposerDraft()
        openAuthDialog("login")
        return
      }
      case "logout": {
        if (trimmedArgs) {
          toast.error("/logout does not take any arguments yet.")
          return
        }
        clearComposerDraft()
        openAuthDialog("logout")
        return
      }
      case "compact": {
        if (composerImages.length > 0) {
          toast.error("Built-in slash commands do not support images.")
          return
        }
        clearComposerDraft()
        await runCompact()
        return
      }
      case "clone": {
        if (trimmedArgs) {
          toast.error("/clone does not take any arguments.")
          return
        }
        if (composerImages.length > 0) {
          toast.error("Built-in slash commands do not support images.")
          return
        }
        clearComposerDraft()
        await runClone()
        return
      }
      case "rename": {
        if (!agentState.agentFile) {
          toast.error("Start the agent before renaming it.")
          return
        }
        if (!trimmedArgs) {
          clearComposerDraft()
          openRenameDialog()
          return
        }
        clearComposerDraft()
        await renameAgentPath(agentState.agentFile, trimmedArgs)
        return
      }
      case "archive":
      case "delete": {
        if (!agentState.agentFile) {
          toast.error("Start the agent before archiving it.")
          return
        }
        clearComposerDraft()
        archiveCurrentAgent()
        return
      }
      case "fork": {
        if (trimmedArgs) {
          toast.error("/fork does not take any arguments.")
          return
        }
        clearComposerDraft()
        await openForkDialog()
        return
      }
      case "tree": {
        if (trimmedArgs) {
          toast.error("/tree does not take any arguments.")
          return
        }
        clearComposerDraft()
        await openTreeDialog()
        return
      }
      case "hide-thinking": {
        clearComposerDraft()
        if (!agentStateRef.current.hideThinkingBlock) {
          await toggleHideThinking()
        }
        return
      }
      case "show-thinking": {
        clearComposerDraft()
        if (agentStateRef.current.hideThinkingBlock) {
          await toggleHideThinking()
        }
        return
      }
      case "hide-tools": {
        clearComposerDraft()
        setToolBlocksHidden(true)
        return
      }
      case "show-tools": {
        clearComposerDraft()
        setToolBlocksHidden(false)
        return
      }
      default:
        toast.error(`Unsupported slash command: /${name}`)
    }
  }

  const handleThemeChange = (value: ThemeFamily) => {
    setThemeFamily(value)
  }

  const handleThemePreviewChange = (
    value: ThemeFamily,
    colorMode: ThemeColorMode
  ) => {
    previewThemeFamily(value, colorMode)
  }

  const handleThemeColorModeChange = (value: ThemeColorMode) => {
    setColorMode(value)
  }

  const composerSnapshot = {
    activeAgentId,
    awaitingFirstTurn: composerDisabled ? false : awaitingFirstTurn,
    canStartPendingQueue:
      !composerDisabled &&
      pendingMessages.length > 0 &&
      (pendingMessages.some((message) => isHeldPendingId(message.pendingId)) ||
        (!agentStore.state.streaming && !agentStore.state.compacting)) &&
      !awaitingFirstTurn &&
      !isSubmitting,
    centerMessages: displaySettingsStore.state.centerMessages,
    composerLineComments: displayedLineComments,
    composerImages: displayedComposerImages,
    composerSkill: displayedComposerSkill,
    composerSyncNonce: composerDraftSeed.syncNonce,
    composerText: displayedComposerText,
    currentPendingMessages: displayedPendingMessages,
    disabled: composerDisabled,
    isCompacting: composerDisabled ? false : agentStore.state.compacting,
    isStreaming: composerDisabled ? false : agentStore.state.streaming,
    isSubmitting: composerDisabled ? false : isSubmitting,
    viewerContextId,
  } satisfies AppShellComposerSnapshot

  React.useLayoutEffect(() => {
    setStoreState(composerStore, composerSnapshot)
  })

  const composerActionsRef = useLatestRef<AppShellComposerActions>({
    abortAgent,
    onPickImages,
    removeLineComment: (id) => {
      setComposerLineComments((current) =>
        current.filter((comment) => comment.id !== id)
      )
    },
    showLineComment: (comment) => {
      if (isComposerFileLineComment(comment)) {
        showAgentFile({
          path: comment.path,
          line: comment.startLine,
          endLine: comment.endLine,
        })
        return
      }
      requestDiffCommentReveal(comment)
      const { commitTab } = comment
      if (!commitTab) {
        chooseChangesScope(
          comment.tabKey.startsWith("branch:") ? "branch" : "uncommitted"
        )
        openRightSidebarTab(GIT_CHANGES_TAB)
        return
      }
      const document = {
        kind: GIT_COMMIT_DIFF_KIND,
        key: commitTab.key,
        title: commitTab.title,
        data: commitTab,
      }
      if (isMobile)
        batch(() =>
          selectTabRowItem(
            documentTabRowItem(sidebarDocumentId(document)),
            mobileTabRowActions
          )
        )
      else
        showPanes(desktopSidebarStore, (layout) =>
          openDocumentTab(layout, document)
        )
    },
    onRemoveComposerImage: (index) => {
      setComposerImages((current) =>
        current.filter((_, imageIndex) => imageIndex !== index)
      )
    },
    addToComposer,
    answerWithPending,
    holdPendingQueue,
    setEditsQueue,
    noteDeliveredMessage: (text, imageCount) => {
      updateOptimisticSidebarAgentPreview({
        preview: promptSidebarPreview(text, imageCount),
      })
    },
    pendingQueueTarget,
    savePendingDraftFollowUps,
    savePendingQueue,
    startPendingQueue,
    runBuiltinSlashCommand,
    onModelPickerOpenChange: (open) => {
      modelOpenRef.current = open
    },
    refreshModels,
    setModel,
    restoreCurrentAgent,
    setThinkingLevel,
    submitPrompt: submitComposerPrompt,
    syncComposerDraft,
    editUserMessage: userMessageEdit.editUserMessage,
    moveDraftToMachine,
  })

  const commandPaletteStateRef = useLatestRef({
    gitAvailable,
    hasAvailableModels: agentStore.state.availableModels.length > 0,
    isMobile,
    selectedSidebarAgents,
    agentFile: agentState.agentFile,
  })

  const sidePanesOnScreen = () => {
    const { layout } = desktopSidebarStore.state
    return (
      layoutPanes(layout.root).length > 1 && panesOnScreen(layout).length > 1
    )
  }
  const openableTabs = () => {
    const { agentId: shownAgentId, cwd = "", draft } = agentStateRef.current
    const repo = queryClient.getQueryData<GhRepo>(
      smithQueryKeys.ghRepo(viewerContextId, normalizeCwd(cwd))
    )
    return addableSidebarTabs(
      availableSidebarTabs({
        agentId: draft ? undefined : shownAgentId,
        cwd,
        externalTabs: readExternalTabs(),
        hasFeature,
        hasGitHubRepo: repo?.available !== false,
        hasProject: Boolean(shownProject.project),
      }),
      () => false
    )
  }
  const tabCommands = (): Array<AppCommand> => {
    const tabs = openableTabs()
    const shortcuts: Partial<Record<TabRowItem, string>> = {
      terminal: appShortcut("J"),
      files: rightSidebarPaneShortcut("files"),
      [GIT_CHANGES_TAB]: rightSidebarPaneShortcut(GIT_CHANGES_TAB),
      [GIT_HISTORY_TAB]: rightSidebarPaneShortcut(GIT_HISTORY_TAB),
    }
    return [
      {
        id: "tab:conversation",
        group: "Tabs",
        title: "Conversation",
        description: "Show the Conversation tab",
        keywords: ["messages", "chat"],
        onSelect: showConversation,
      },
      ...tabs.map(({ item, label, keywords = [] }): AppCommand => {
        const shortcut = shortcuts[item]
        return {
          id: `tab:${item}`,
          group: "Tabs",
          title: label,
          description: `Open the ${label} tab`,
          shortcut: shortcut && formatShortcutLabel(shortcut),
          keywords: ["show", "pane", ...keywords],
          onSelect: () =>
            item === "terminal" ? showTerminal() : openRightSidebarTab(item),
        }
      }),
    ]
  }

  const buildCommandPaletteCommands = () => {
    const commandState = commandPaletteStateRef.current
    const {
      cwd,
      project = cwd,
      thinkingLevel: currentThinkingLevel,
    } = agentStateRef.current
    const projectCommands: Array<AppCommand> =
      project && !isNoProject(project)
        ? [
            {
              id: "move-project",
              group: "Sidebar",
              title: `Move ${formatFolderName(project)}…`,
              description: "Move the project folder to a new path",
              keywords: ["project", "directory", "folder", "rename", "path"],
              onSelect: () =>
                emitSmithEvent("smith:move-project", { machineId, project }),
            },
            {
              id: "archive-old-agents",
              group: "Sidebar",
              title: `Archive old agents of ${formatFolderName(project)}…`,
              description: "Archive the agents that you did not use for a time",
              keywords: ["project", "delete", "clean", "agents"],
              onSelect: () => openDeleteOldProjectAgentsDialog(project),
            },
          ]
        : []
    const commands: Array<AppCommand> = [
      {
        id: "new-agent",
        group: "Agents",
        title: "New agent",
        description: "Create a new draft agent",
        shortcut: formatShortcutLabel(appShortcut("N")),
        keywords: ["create", "draft", "agent"],
        onSelect: createAgent,
      },
      {
        id: "open-agents",
        group: "Agents",
        title: "Open agents",
        description: "Search and switch agents",
        shortcut: formatShortcutLabel(appShortcut("S")),
        keywords: ["agent", "search", "switch", "jump"],
        onSelect: openAgentsDialog,
      },
      {
        id: "inbox",
        group: "Agents",
        title: "Inbox",
        description: "Show the agents that need you",
        shortcut: formatShortcutLabel(appShortcut("I")),
        keywords: ["agent", "waiting", "question", "done", "unread"],
        onSelect: openInbox,
      },
      {
        id: "overview",
        group: "Agents",
        title: "Overview",
        description: "See all active and unread agents on one map",
        shortcut: formatShortcutLabel(appShortcut("O")),
        keywords: ["home", "map", "diagram", "canvas", "active", "unread"],
        onSelect: openOverview,
      },
      {
        id: "projects",
        group: "Agents",
        title: "Projects",
        description: "Open a project and its main agent",
        shortcut: formatShortcutLabel(appShortcut("G")),
        keywords: ["folder", "repository", "main agent", "list"],
        onSelect: openProjects,
      },
      ...tabCommands(),
      {
        id: "open-git-view",
        group: "Git",
        title: commandState.isMobile
          ? "Toggle right sidebar tab"
          : sidePanesOnScreen()
            ? "Hide side panes"
            : "Show side panes",
        description: commandState.isMobile
          ? "Switch the mobile right sidebar tab on or off"
          : "Show the conversation alone, or with the panes beside it",
        shortcut: formatShortcutLabel(sidePanesShortcut),
        keywords: [
          "right",
          "sidebar",
          "git",
          "changes",
          "branch",
          "commit",
          "panel",
          "pane",
        ],
        onSelect: toggleGitPanel,
      },
      ...(commandState.isMobile
        ? []
        : [
            {
              id: "expand-pane",
              group: "Workspace",
              title: "Maximize or minimize pane",
              description: "Show the pane that you used last alone, or not",
              shortcut: formatShortcutLabel(expandPaneShortcut),
              keywords: ["pane", "expand", "shrink", "zoom", "full"],
              onSelect: () => paneAreaRef.current?.toggleFocusedPane(),
            } satisfies AppCommand,
            {
              id: "next-tab",
              group: "Workspace",
              title: "Next tab",
              description: "Show the next open tab of the pane",
              shortcut: formatShortcutLabel(nextTabShortcut),
              keywords: ["pane", "switch", "cycle"],
              onSelect: () => void showAdjacentTab(1),
            } satisfies AppCommand,
            {
              id: "previous-tab",
              group: "Workspace",
              title: "Previous tab",
              description: "Show the previous open tab of the pane",
              shortcut: formatShortcutLabel(previousTabShortcut),
              keywords: ["pane", "switch", "cycle", "back"],
              onSelect: () => void showAdjacentTab(-1),
            } satisfies AppCommand,
            {
              id: "move-tab-left",
              group: "Workspace",
              title: "Move tab left",
              description: "Move the shown tab of the pane one place",
              shortcut: formatShortcutLabel(moveTabLeftShortcut),
              keywords: ["pane", "order", "reorder"],
              onSelect: () => void moveShownTab(-1),
            } satisfies AppCommand,
            {
              id: "move-tab-right",
              group: "Workspace",
              title: "Move tab right",
              description: "Move the shown tab of the pane one place",
              shortcut: formatShortcutLabel(moveTabRightShortcut),
              keywords: ["pane", "order", "reorder"],
              onSelect: () => void moveShownTab(1),
            } satisfies AppCommand,
            {
              id: "close-tab",
              group: "Workspace",
              title: "Close tab",
              description: "Close the shown tab of the pane that you used last",
              shortcut: formatShortcutLabel(closeTabShortcut),
              keywords: ["pane", "remove", "hide"],
              notInRecent: true,
              onSelect: closeShownTab,
            } satisfies AppCommand,
          ]),
      {
        id: "open-preview",
        group: "Workspace",
        title: "Preview a dev server",
        description: "Show a dev server of this machine in the Browser tab",
        keywords: ["preview", "browser", "dev", "server", "localhost", "port"],
        onSelect: () => {
          setBrowserMode(machineId, "preview")
          openRightSidebarTab("browser")
        },
      },
      ...(commandPaletteStateRef.current.gitAvailable
        ? [
            {
              id: "commit-changes",
              group: "Git",
              title: "Commit changes",
              description: "Open the Git commit dialog",
              shortcut: formatShortcutLabel(appShortcut("C")),
              keywords: ["git", "commit", "changes", "stage"],
              onSelect: openCommitDialog,
            },
            {
              id: "push-changes",
              group: "Git",
              title: "Push changes",
              description: "Push local commits to the remote",
              shortcut: formatShortcutLabel(appShortcut("P")),
              keywords: ["git", "push", "remote", "upstream"],
              onSelect: pushGitChanges,
            },
            {
              id: "force-push-changes",
              group: "Git",
              title: "Force push changes",
              description: "Force push local commits with --force-with-lease",
              shortcut: formatShortcutLabel(appShortcut("Shift+P")),
              keywords: ["git", "force", "push", "remote", "upstream", "lease"],
              notInRecent: true,
              onSelect: forcePushGitChanges,
            },
            {
              id: "fetch-changes",
              group: "Git",
              title: "Fetch changes",
              description: "Check for incoming commits without merging",
              keywords: ["git", "fetch", "remote", "upstream", "pull"],
              onSelect: () =>
                fetchChanges(agentStateRef.current.cwd?.trim() || ""),
            },
            {
              id: "pull-changes",
              group: "Git",
              title: "Pull changes",
              description: "Pull remote changes into the current branch",
              shortcut: formatShortcutLabel(pullShortcut),
              keywords: ["git", "pull", "remote", "upstream"],
              onSelect: pullGitChanges,
            },
          ]
        : []),
      {
        id: "focus-prompt",
        group: "Assistant",
        title: "Focus prompt",
        description: "Move focus to the prompt field",
        shortcut: formatShortcutLabel(appShortcut("Enter")),
        keywords: ["prompt", "composer", "input", "message", "reply"],
        onSelect: focusPrompt,
      },
      {
        id: "set-model",
        group: "Assistant",
        title: "Set model and effort",
        description: "Open the model picker",
        shortcut: formatShortcutLabel(appShortcut("M")),
        keywords: ["model", "provider", "picker", "choose"],
        onSelect: () => {
          if (!commandPaletteStateRef.current.hasAvailableModels) {
            throw new Error("No models are available right now.")
          }

          focusModelSelector()
        },
      },
      {
        id: "add-project",
        group: "Sidebar",
        title: "Add Project",
        description: "Add a project to the sidebar",
        shortcut: formatShortcutLabel(appShortcut("D")),
        keywords: ["workspace", "sidebar", "project", "directory", "folder"],
        onSelect: openAddProjectDialog,
      },
      ...projectCommands,
      {
        id: "machines",
        group: "Sidebar",
        title: "Machines",
        description: "See how your computers do, update and repair them",
        shortcut: formatShortcutLabel(appShortcut("U")),
        keywords: [
          "computer",
          "ssh",
          "remote",
          "hub",
          "host",
          "update",
          "ports",
        ],
        onSelect: openMachines,
      },
      {
        id: "add-machine",
        group: "Sidebar",
        title: "Add Machine",
        description: "Connect another computer over SSH",
        keywords: ["computer", "ssh", "remote", "hub", "host", "tailscale"],
        onSelect: () => openAddMachine(),
      },
      {
        id: "conversation-tree",
        group: "Agents",
        title: "Open tree",
        description: "Go to an earlier point in the conversation tree",
        shortcut: "Esc Esc",
        keywords: ["tree", "branch", "history", "navigate"],
        onSelect: openTreeDialog,
      },
      {
        id: "fork-conversation",
        group: "Agents",
        title: "Fork conversation",
        description: "Start a new agent from an earlier user message",
        shortcut: formatShortcutLabel(appShortcut("F")),
        keywords: ["fork", "branch", "draft"],
        onSelect: openForkDialog,
      },
      {
        id: "clone-conversation",
        group: "Agents",
        title: "Clone conversation",
        description:
          "Copy the current branch of the conversation into a new agent",
        keywords: ["clone", "branch", "duplicate", "agent"],
        onSelect: runClone,
      },
      {
        id: "compact-conversation",
        group: "Agents",
        title: "Compact",
        description: "Compact the conversation with /compact",
        keywords: ["compact", "context", "compress", "summarize"],
        notInRecent: true,
        onSelect: runCompact,
      },
      {
        id: "cycle-reasoning",
        group: "Assistant",
        title: "Next effort level",
        description: `Current level: ${currentThinkingLevel}`,
        shortcut: formatShortcutLabel(appShortcut("R")),
        keywords: ["thinking", "reasoning", "level", "cycle", "next"],
        onSelect: () => {
          void cycleThinkingLevel(1)
        },
      },
      {
        id: "previous-reasoning",
        group: "Assistant",
        title: "Previous effort level",
        description: `Current level: ${currentThinkingLevel}`,
        shortcut: formatShortcutLabel(appShortcut("Shift+R")),
        keywords: [
          "thinking",
          "reasoning",
          "level",
          "cycle",
          "previous",
          "back",
        ],
        onSelect: () => {
          void cycleThinkingLevel(-1)
        },
      },
      {
        id: "login-provider",
        group: "App",
        title: "Login to provider",
        description: "Configure provider API key or subscription auth",
        keywords: ["login", "auth", "api key", "oauth", "provider"],
        onSelect: () => openAuthDialog("login"),
      },
      {
        id: "logout-provider",
        group: "App",
        title: "Logout from provider",
        description: "Remove stored provider credentials",
        keywords: ["logout", "auth", "api key", "oauth", "provider"],
        onSelect: () => openAuthDialog("logout"),
      },
      {
        id: "open-settings",
        group: "App",
        title: "Open settings",
        description: "Open app settings",
        shortcut: formatShortcutLabel(appShortcut(",")),
        keywords: ["settings", "theme", "notifications", "display"],
        onSelect: openSettingsDialog,
      },
    ]

    if (commandState.agentFile) {
      commands.splice(1, 0, {
        id: "rename-agent",
        group: "Agents",
        title: "Rename agent",
        description: "Rename the current agent",
        shortcut: formatShortcutLabel(appShortcut("E")),
        keywords: ["rename", "title", "name"],
        onSelect: openRenameDialog,
      })
      const currentEntry = currentAgentListEntry()
      if (currentEntry && !agentStateRef.current.archived) {
        const title = getCurrentAgentTitleFromState(agentStateRef.current)
        const pinned = sidebarStore.state.state.pinnedSidebarAgentKeys.includes(
          agentListEntryKey(currentEntry)
        )
        commands.push({
          id: "pin-agent",
          group: "Agents",
          title: pinned ? "Unpin agent" : "Pin agent",
          description: pinned
            ? `Take ${title} out of Pinned`
            : `Keep ${title} at the top of the sidebar`,
          keywords: ["pin", "unpin", "pinned", "sidebar", "favorite"],
          onSelect: () =>
            emitSmithEvent("smith:agent-menu", {
              machineId,
              entry: currentEntry,
              action: "pin",
            }),
        })
      }
      commands.push(
        agentStateRef.current.archived
          ? {
              id: "restore-agent",
              group: "Agents",
              title: "Restore agent",
              description: `Restore ${getCurrentAgentTitleFromState(
                agentStateRef.current
              )}`,
              keywords: ["restore", "unarchive", "archived", "agent"],
              onSelect: restoreCurrentAgent,
            }
          : {
              id: "delete-agent",
              group: "Agents",
              title: "Archive agent",
              description: `Archive ${getCurrentAgentTitleFromState(
                agentStateRef.current
              )}`,
              shortcut: formatShortcutLabel(appShortcut("X")),
              keywords: ["archive", "delete", "remove", "agent"],
              notInRecent: true,
              onSelect: () => {
                archiveCurrentAgent()
              },
            }
      )
    }

    if (commandState.selectedSidebarAgents.length > 0) {
      commands.push({
        id: "delete-selected-agents",
        group: "Sidebar",
        title: "Archive selected sidebar agents",
        description: `Archive ${
          commandState.selectedSidebarAgents.length
        } selected sidebar ${
          commandState.selectedSidebarAgents.length === 1 ? "agent" : "agents"
        }`,
        keywords: ["archive", "delete", "selected", "sidebar", "agents"],
        notInRecent: true,
        onSelect: () => {
          archiveAgents(commandPaletteStateRef.current.selectedSidebarAgents)
        },
      })
    }

    return [
      ...commands,
      ...(settingsDialogRef.current?.getPaletteCommands() ?? []),
    ]
  }
  const commandPaletteCommandsRef = useLatestRef(buildCommandPaletteCommands)

  const abortCompact = async () => {
    if (!compactRunningRef.current) return
    compactAbortRequestedRef.current = true
    await abortAgent()
  }

  const shortcutActionsRef = useLatestRef({
    abortCompact,
    abortAgent,
    createAgent,
    closeCommandPalette,
    forcePushGitChanges,
    focusModelSelector,
    focusPrompt,
    focusAgentSearch,
    editQueue: () => {
      const edits = composerPanelRef.current?.editQueue() ?? false
      if (edits) showConversation()
      return edits
    },
    jumpToNextMessage: () => {
      showConversation()
      conversationFrameRef.current?.jumpToNextMessage()
    },
    jumpToPreviousMessage: () => {
      showConversation()
      conversationFrameRef.current?.jumpToPreviousMessage()
    },
    openAddProjectDialog,
    openCommandPalette,
    openCommitDialog,
    archiveAgents,
    archiveCurrentAgent,
    openForkDialog,
    openRenameDialog,
    openAgentsDialog,
    openMachines,
    openOverview,
    openProjects,
    openInbox,
    openSettingsDialog,
    openTreeDialog,
    pullGitChanges,
    pushGitChanges,
    scrollConversationToBottom: () => {
      showConversation()
      conversationFrameRef.current?.scrollConversationToBottom()
    },
    toggleFocusedPane: () => paneAreaRef.current?.toggleFocusedPane(),
    showAdjacentTab,
    moveShownTab,
    closeShownTab,
    toggleGitPanel,
    toggleRightSidebarPane,
    toggleTerminal,
    toggleHideThinking,
    toggleHideToolBlocks,
    cycleThinkingLevel,
  })

  const shortcutStateRef = useLatestRef<AppShellShortcutState>({
    currentTab: isMobile ? appUiStore.state.currentTab : "conversation",
    selectedSidebarAgents,
    agentHasAvailableModels: agentStore.state.availableModels.length > 0,
    agentHasFile: Boolean(agentState.agentFile),
    agentIsStreaming: agentStore.state.streaming,
    sidebarAgentEntriesByKey,
  })

  const showSearchHit: AppShellAgentHeaderActions["onSearchHit"] = async (
    hit,
    query,
    signal
  ) => {
    const before = agentStateRef.current
    const agentId = before.agentId
    if (!agentId) throw new Error("No conversation")
    const load = (after: number, limit: number, abort?: AbortSignal) =>
      fetchJson<Extract<AgentHistoryResponse, { ok: true }>>(
        historyPageUrl(agentId, { after, limit }),
        { signal: abort }
      )
    const loaded = (state: AgentState) =>
      state.headItems.find((item) => item.itemKey === hit.id) ??
      state.items.find((item) => item.itemKey === hit.id)
    const page = loaded(before)
      ? undefined
      : await load(Math.max(0, hit.index - 12), 25, signal)
    signal.throwIfAborted()
    const state = agentStateRef.current
    const item = loaded(state) ?? page?.items[hit.index - page.offset]
    if (state.agentKey !== before.agentKey || item?.itemKey !== hit.id)
      throw new Error("Message changed")
    showConversation()
    await new Promise<void>((resolve) =>
      window.requestAnimationFrame(() => resolve())
    )
    signal.throwIfAborted()
    const frame = conversationFrameRef.current
    if (!frame || agentStateRef.current.agentKey !== before.agentKey)
      throw new Error("Conversation changed")
    frame.showSearchHit({ agentId, hit, query, item, page, load })
  }

  const shownMessageRef = React.useRef<AbortController | null>(null)
  useSmithEvent("smith:show-message", (detail) => {
    if (detail.machineId !== machineId || detail.agentId !== activeAgentId)
      return
    shownMessageRef.current?.abort()
    const controller = new AbortController()
    shownMessageRef.current = controller
    const show = async () => {
      const place = await fetchJson<{
        id: string
        index: number
        role: SearchHit["role"]
        callId?: string
      }>(
        buildRequestUrl("/api/agent/locate", {
          machineId,
          contextId: viewerContextId,
          agentId: detail.agentId,
          searchParams: { entry: detail.entryId },
        }),
        { signal: controller.signal }
      )
      await showSearchHit(
        {
          id: place.id,
          index: place.index,
          role: place.callId ? "tool" : place.role,
          snippet: "",
          ...(place.callId ? { callId: place.callId } : {}),
        },
        "",
        controller.signal
      )
    }
    void show().catch((error: unknown) => {
      if (controller.signal.aborted) return
      toast.error("Could not show the message", {
        description: error instanceof Error ? error.message : String(error),
      })
    })
  })

  useSmithEvent("smith:add-images", (detail) => {
    if (detail.machineId !== machineId || detail.agentId !== activeAgentId)
      return
    if (agentStateRef.current.archived) {
      toast.info("Restore the agent to send it a message.")
      return
    }
    showConversation()
    void onPickImages(detail.files).then(() =>
      composerPanelRef.current?.focusPrompt({ preventScroll: true })
    )
  })

  useSmithEvent("smith:add-file-mention", (detail) => {
    if (detail.machineId !== machineId) return
    if (agentStateRef.current.archived) {
      toast.info("Restore the agent to send it a message.")
      return
    }
    showConversation()
    addToComposer(`${detail.mention} `, [], " ")
    composerPanelRef.current?.focusPrompt({ preventScroll: true })
  })

  useSmithEvent("smith:project-file-moved", ({ cwd, ...move }) => {
    if (move.machineId !== machineId || cwd !== fileEditCwd) return
    const openPaths = [
      ...layoutFilePaths(desktopSidebarStore.state.layout),
      ...phoneFileTabs(),
    ].filter((path) => isMovedFile(path, move, cwd))
    endProjectFileEdits(machineId, cwd, openPaths)
    if (move.to) {
      const moved = (path: string) => movedTabPath(path, move, cwd)
      changeLayout(desktopSidebarStore, (layout) => moveFileTabs(layout, moved))
      moveRightSidebarFiles(phoneSidebarStore, moved)
      return
    }
    changeLayout(desktopSidebarStore, (layout) =>
      closeTabs(layout, openPaths.map(fileTabRowItem))
    )
    for (const path of openPaths) closeRightSidebarFile(phoneSidebarStore, path)
  })

  const agentHeaderActionsRef = useLatestRef<AppShellAgentHeaderActions>({
    createAgent,
    onDeleteCurrentAgent: archiveCurrentAgent,
    onForkAgent: openForkDialog,
    onMakeMainAgent: () => {
      const entry = currentAgentListEntry()
      if (entry)
        emitSmithEvent("smith:agent-menu", { machineId, entry, action: "main" })
    },
    onSearchHit: showSearchHit,
    onOpenRightSidebarTab: openRightSidebarTab,
    onRenameAgent: openRenameDialog,
    onRestoreCurrentAgent: restoreCurrentAgent,
    onRunCompact: runCompact,
    onToggleHideThinking: toggleHideThinking,
    onToggleHideToolBlocks: toggleHideToolBlocks,
    onTreeAgent: openTreeDialog,
  })

  useAppShellShortcuts({
    addProjectOpenRef,
    commandPaletteOpenRef,
    compactRunningRef,
    deleteOpenRef,
    forkOpenRef,
    gitCommitOpenRef,
    modelOpenRef,
    moveAgentProjectOpenRef,
    pendingUiRequestOpenRef: uiRequestOpenRef,
    renameOpenRef,
    agentSearchInputRef,
    agentsOpenRef,
    settingsOpenRef,
    shortcutActionsRef,
    shortcutStateRef,
    treeOpenRef,
  })

  React.useImperativeHandle(
    ref,
    () => ({
      createAgent,
      openAddProjectDialog,
      openCommandPalette,
      archiveAgents,
      openDeleteOldProjectAgentsDialog,
      moveAgentToProject,
      openMoveAgentProjectDialogForEntry,
      openRenameDialogForEntry,
      openAgentsDialog,
      openSettingsDialog,
      setAgentUnread,
      markAgentsRead,
      selectAgent: handleSelectAgent,
    }),
    [
      createAgent,
      handleSelectAgent,
      openAddProjectDialog,
      openCommandPalette,
      moveAgentToProject,
      archiveAgents,
      openDeleteOldProjectAgentsDialog,
      openMoveAgentProjectDialogForEntry,
      openRenameDialogForEntry,
      openAgentsDialog,
      openSettingsDialog,
      setAgentUnread,
      markAgentsRead,
    ]
  )

  const newAgentButton = (
    <NewAgentButton
      actionsRef={agentHeaderActionsRef}
      defaultNewAgentProject={defaultNewAgentProject}
    />
  )

  return (
    <ShellContextProviders
      conversationItemsStore={conversationItemsStore}
      fileLineComments={fileLineComments}
      hasNoProject={hasNoProject}
      shownProject={shownProject}
      sidebarStore={sidebarStore}
    >
      <AppShellWindowEffectsHost
        isAgentViewLoading={isAgentViewLoading}
        loadingDisplayAgentTitle={loadingDisplayAgentTitle}
        notificationStore={notificationStore}
        agentStore={agentStore}
        sidebarStore={sidebarStore}
        onSelectAgent={handleSelectAgent}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {sidebar}
        <SidebarInset className="min-h-0 overflow-hidden">
          <AppShellTabsController
            actionsRef={composerActionsRef}
            appUiStore={appUiStore}
            diffLineComments={displayedDiffLineComments}
            composerPanelRef={composerPanelRef}
            contextUsageStore={contextUsageStore}
            conversationFrameRef={conversationFrameRef}
            conversationItemsStore={conversationItemsStore}
            defaultNewAgentProject={defaultNewAgentProject}
            displaySettingsStore={displaySettingsStore}
            fileInputRef={fileInputRef}
            newAgentButton={newAgentButton}
            paneAreaRef={paneAreaRef}
            header={
              <AppShellAgentHeader
                actionsRef={agentHeaderActionsRef}
                displayAgentCwd={displayAgentCwd}
                loadingDisplayAgentTitle={loadingDisplayAgentTitle}
                displaySettingsStore={displaySettingsStore}
                isAgentViewLoading={isAgentViewLoading}
                newAgentButton={newAgentButton}
                agentStore={agentStore}
                sidebarStore={sidebarStore}
                viewerContextId={viewerContextId}
              />
            }
            historyLoad={historyLoad}
            isAgentViewLoading={isAgentViewLoading}
            isSubmitting={isSubmitting}
            isMobile={isMobile}
            isStartView={shownProject.isStart}
            newAgentProjectOptions={newAgentProjectOptions}
            onCancelCompaction={abortCompact}
            onCreateAgent={(cwdOverride) => {
              void createAgent(cwdOverride)
            }}
            onLoadHistory={loadHistory}
            onUnloadHistory={unloadHistory}
            onPrefetchHistoryHead={prefetchHistoryHead}
            onOpenAddProjectDialog={openAddProjectDialog}
            desktopSidebarStore={desktopSidebarStore}
            onAddDiffLineComment={addComposerDiffLineComment}
            onChangeSidebarQuietly={changeSidebarQuietly}
            onClosePhoneTerminal={() =>
              setCurrentTab((tab) =>
                tab === "terminal" ? "conversation" : tab
              )
            }
            onCloseSidebarTabs={closeSidebarTabs}
            onHideTerminal={toggleTerminal}
            onOpenFileViewTab={openFileViewTab}
            phoneFileActions={phoneFileActions}
            phoneSidebarStore={phoneSidebarStore}
            routeAgentId={agentId}
            agentStore={agentStore}
            store={composerStore}
            viewerContextId={viewerContextId}
            workingStateStore={workingStateStore}
            awaitingFirstTurn={awaitingFirstTurn}
            onValueChange={setCurrentTab}
            onSelectMobileTab={(item) =>
              selectTabRowItem(item, mobileTabRowActions)
            }
          />
        </SidebarInset>
      </div>

      <AppShellFloatingControllers
        activeAgentId={activeAgentId}
        addProjectDialogRef={addProjectDialogRef}
        addProjectOpenRef={addProjectOpenRef}
        addProjectPath={addProjectPathForDialog}
        openProjectOnMachine={openProjectOnMachine}
        baseSidebarProjects={baseSidebarProjects}
        commandPaletteCommandsRef={commandPaletteCommandsRef}
        commandPaletteOpenRef={commandPaletteOpenRef}
        commandPaletteRef={commandPaletteRef}
        currentAgentQueryScope={currentAgentQueryScope}
        currentTheme={currentTheme}
        currentThemeColorMode={currentThemeColorMode}
        authDialogRef={authDialogRef}
        authOpenRef={authOpenRef}
        deleteDialogRef={deleteDialogRef}
        deleteOpenRef={deleteOpenRef}
        deleteAgents={deleteAgents}
        archiveAgents={archiveAgents}
        deleteOldProjectAgentsDialogRef={deleteOldProjectAgentsDialogRef}
        deleteOldProjectAgentsOpenRef={deleteOldProjectAgentsOpenRef}
        notificationStore={notificationStore}
        forkDialogRef={forkDialogRef}
        forkOpenRef={forkOpenRef}
        gitCommitDialogRef={gitCommitDialogRef}
        gitCommitOpenRef={gitCommitOpenRef}
        displaySettingsStore={displaySettingsStore}
        knownProjects={knownProjects}
        moveAgentProjectDialogRef={moveAgentProjectDialogRef}
        moveAgentProjectOpenRef={moveAgentProjectOpenRef}
        moveAgentProjectTargetToPath={moveAgentProjectTargetToPath}
        onAutoScrollEnabledChange={setAutoScroll}
        onCenterMessagesChange={setMessagesCentered}
        onHideThinkingBlocksChange={(hidden) => {
          void setThinkingBlocksHidden(hidden)
        }}
        onHideToolBlocksChange={setToolBlocksHidden}
        onAgentDoneDesktopNotificationsEnabledChange={
          handleAgentDoneDesktopNotificationsEnabledChange
        }
        onAgentDoneSoundEnabledChange={handleAgentDoneSoundEnabledChange}
        onAgentDialogSelect={handleSelectAgent}
        onThemeChange={handleThemeChange}
        onThemeColorModeChange={handleThemeColorModeChange}
        onThemePreviewChange={handleThemePreviewChange}
        systemTheme={systemTheme}
        recentProjectsStore={recentProjectsStore}
        renameDialogRef={renameDialogRef}
        renameOpenRef={renameOpenRef}
        renameAgentPath={renameAgentPath}
        agentCwd={shownFolder(agentState)}
        agentsDialogProject={agentsDialogProject}
        agentsDialogRef={agentsDialogRef}
        agentsOpenRef={agentsOpenRef}
        agentStore={agentStore}
        settingsDialogRef={settingsDialogRef}
        settingsOpenRef={settingsOpenRef}
        sidebarStore={sidebarStore}
        treeDialogRef={treeDialogRef}
        treeOpenRef={treeOpenRef}
        uiRequestDialogRef={uiRequestDialogRef}
        uiRequestOpenRef={uiRequestOpenRef}
        viewerContextId={viewerContextId}
      />
    </ShellContextProviders>
  )
}

function ShellContextProviders({
  conversationItemsStore,
  fileLineComments,
  hasNoProject,
  shownProject,
  sidebarStore,
  children,
}: {
  conversationItemsStore: ConversationItemsStore
  fileLineComments: FileLineCommentsValue
  hasNoProject: boolean
  shownProject: ShownProject
  sidebarStore: AppShellSidebarStore
  children: React.ReactNode
}) {
  return (
    <FileLineCommentsProvider value={fileLineComments}>
      <SidebarStoreProvider value={sidebarStore}>
        <ConversationItemsProvider value={conversationItemsStore}>
          <NoProjectContext value={hasNoProject}>
            <ShownProjectContext value={shownProject}>
              {children}
            </ShownProjectContext>
          </NoProjectContext>
        </ConversationItemsProvider>
      </SidebarStoreProvider>
    </FileLineCommentsProvider>
  )
}

export function SmithAppShell({
  agentId,
  view,
  onSelectAgent,
}: {
  agentId?: string
  view?: WindowView
  onSelectAgent?: (
    agentId?: string,
    options?: SelectAgentNavigationOptions
  ) => void
}) {
  const machineId = useMachineId()
  const [viewerContextId, setViewerContextId] = React.useState("")
  const [sidebarStore] = React.useState<AppShellSidebarStore>(() =>
    createAppShellSidebarStore()
  )
  const agentSearchInputRef = React.useRef<HTMLInputElement | null>(null)
  const agentWorkspaceRef = React.useRef<AppShellAgentWorkspaceHandle | null>(
    null
  )

  React.useLayoutEffect(() => {
    const storedContext = window.localStorage.getItem(
      VIEWER_CONTEXT_STORAGE_KEY
    )
    const nextContext = storedContext?.trim() || createContextId()
    safeLocalStorageSetItem(VIEWER_CONTEXT_STORAGE_KEY, nextContext)
    setViewerContextId(nextContext)

    startSidebarSync(machineId, nextContext)

    const storedProjects = readStoredSidebarProjects(machineId)
    const nextProjects = normalizeStoredProjectList(storedProjects.projects)
    const nextBootstrapProjects = nextProjects.slice(
      0,
      INITIAL_SIDEBAR_BOOTSTRAP_PROJECT_COUNT
    )
    const nextPinnedAgentKeys = readStoredPinnedAgentKeys(machineId)
    sidebarStore.setSidebarState((current) => {
      if (
        sameStringArray(current.sidebarProjects, nextProjects) &&
        sameStringArray(
          current.initialSidebarBootstrapProjects,
          nextBootstrapProjects
        ) &&
        sameStringArray(current.pinnedSidebarAgentKeys, nextPinnedAgentKeys)
      ) {
        return current
      }

      return {
        sidebarProjects: nextProjects,
        initialSidebarBootstrapProjects: nextBootstrapProjects,
        pinnedSidebarAgentKeys: nextPinnedAgentKeys,
      }
    })
  }, [sidebarStore])

  return (
    <AppShellAgentWorkspace
      ref={agentWorkspaceRef}
      viewerContextId={viewerContextId}
      agentId={agentId}
      view={view}
      onSelectAgent={onSelectAgent}
      sidebar={
        <AppShellSidebarController
          viewerContextId={viewerContextId}
          sidebarStore={sidebarStore}
          agentWorkspaceRef={agentWorkspaceRef}
        />
      }
      sidebarStore={sidebarStore}
      agentSearchInputRef={agentSearchInputRef}
    />
  )
}
