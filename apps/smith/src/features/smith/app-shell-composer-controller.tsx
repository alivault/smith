import * as React from "react"
import {
  ArchiveIcon,
  CheckIcon,
  ChevronDownIcon,
  FolderIcon,
  FolderPlusIcon,
  GitBranchIcon,
  ServerIcon,
  XIcon,
} from "lucide-react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "@/lib/smith/toast"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { TitleTooltip } from "@/components/ui/tooltip"
import { projectsByLastUse } from "@/features/smith/agent-rows"
import { ProjectIcon, ProjectLabel } from "@/features/smith/project-icon"
import { useSidebarAgentSource } from "@/features/smith/sidebar"
import {
  formatFolderName,
  useLatestRef,
  useStableEvent,
} from "@/features/smith/app-shell-common"
import type { AppShellDisplaySettingsState } from "@/features/smith/app-shell-types"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import type { ConversationQueueHandle } from "@/features/smith/conversation-queue"
import {
  useMachineFeature,
  useMachineReadOnly,
  useMachines,
  type MachineInfo,
} from "@/features/smith/machine-store"
import { useHasMachineGroups } from "@/features/smith/machines"
import { openMachine } from "@/lib/smith/machine"
import { NewAgentWorktreeToggle } from "@/features/smith/agent/worktree-toggle"
import {
  ComposerPanel,
  type ComposerPanelHandle,
} from "@/features/smith/composer-panel"
import type { ComposerContextUsageStore } from "@/features/smith/context-usage"
import { smithQueryKeys } from "@/features/smith/query-keys"
import {
  useSelector,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import type {
  AppShellComposerActions,
  AppShellComposerSnapshot,
} from "@/features/smith/app-shell-composer-state"
import {
  normalizeStoredProjectList,
  type AgentState,
  type StreamingBehavior,
} from "@/lib/smith"
import { isApiErrorResponse } from "@/lib/smith/api"
import type {
  FileCompletionsResponse,
  GitActionResponse,
  GitChangesResponse,
  GitLocalBranch,
  GitStatusResponse,
  PathCompletionsResponse,
} from "@/lib/smith/api"
import { MachineProvider, useMachineId } from "@/lib/smith/machine-context"
import {
  isNoProject,
  NO_PROJECT,
  NO_PROJECT_FEATURE,
  NO_PROJECT_LABEL,
} from "@/lib/smith/no-project"

type GitStatusData = Extract<GitStatusResponse, { ok: true }>
type GitChangesData = Extract<GitChangesResponse, { ok: true }>

function useAppShellComposerSnapshot(
  store: SmithStore<AppShellComposerSnapshot>
) {
  return useSelector(store)
}

function gitStatusQueryOptions({
  machineId,
  cwd,
  viewerContextId,
}: {
  machineId: string
  cwd: string
  viewerContextId: string
}) {
  return {
    queryKey: smithQueryKeys.gitStatus(viewerContextId, cwd),
    queryFn: () =>
      fetchJson<GitStatusData>(
        buildRequestUrl(`/api/git-status?cwd=${encodeURIComponent(cwd)}`, {
          machineId,
          contextId: viewerContextId,
        })
      ),
    staleTime: 30_000,
    gcTime: 600_000,
  }
}

function gitBranchesQueryOptions({
  machineId,
  cwd,
  viewerContextId,
}: {
  machineId: string
  cwd: string
  viewerContextId: string
}) {
  return {
    queryKey: smithQueryKeys.gitBranches(viewerContextId, cwd),
    queryFn: () =>
      fetchJson<GitChangesData>(
        buildRequestUrl(
          `/api/git-changes?cwd=${encodeURIComponent(cwd)}&gitScope=branches`,
          { machineId, contextId: viewerContextId }
        )
      ),
    staleTime: 30_000,
    gcTime: 600_000,
  }
}

function currentBranchLabel(value: {
  branch?: string
  detached: boolean
  revision?: string
}) {
  if (value.detached)
    return value.revision ? `detached ${value.revision}` : "detached"
  return value.branch?.trim() || ""
}

function localBranchTrackText(branch: GitLocalBranch) {
  if (!branch.upstream) return ""
  if (branch.upstreamGone) return "gone"
  const ahead = Number.isInteger(branch.ahead) ? branch.ahead : 0
  const behind = Number.isInteger(branch.behind) ? branch.behind : 0
  if (ahead > 0 && behind > 0) return `ahead ${ahead}, behind ${behind}`
  if (ahead > 0) return `ahead ${ahead}`
  if (behind > 0) return `behind ${behind}`
  return "synced"
}

function ProjectPickerItems({
  machineId,
  projects,
  selected,
  disabled,
  onSelect,
}: {
  machineId: string
  projects: ReadonlyArray<string>
  selected?: string
  disabled?: boolean
  onSelect: (project: string) => void
}) {
  const source = useSidebarAgentSource(machineId)
  const [lastUse] = React.useState(() => source?.store.state.lastUseByProject)
  const { onAddProject, onRemoveProject } = source?.projectActions ?? {}
  const paths = projectsByLastUse(
    normalizeStoredProjectList([selected, ...(source?.projects ?? projects)]),
    lastUse
  )
  const remove = (project: string) => {
    onRemoveProject?.(project)
    toast.success(`Removed ${formatFolderName(project)} from the sidebar`, {
      description: "Its files and agents are not deleted.",
      action: { label: "Undo", onClick: () => onAddProject?.(project) },
    })
  }
  return (
    <MachineProvider machineId={machineId}>
      <NoProjectItem
        isSelected={isNoProject(selected)}
        isLast={paths.length === 0}
        disabled={disabled}
        onSelect={onSelect}
      />
      {paths.map((project) => {
        const canRemove = project !== selected && Boolean(onRemoveProject)
        return (
          <DropdownMenuItem
            key={project}
            disabled={disabled}
            className="group/project"
            onClick={() => onSelect(project)}
            onKeyDown={(event) => {
              if (!canRemove) return
              if (event.key !== "Delete" && event.key !== "Backspace") return
              event.preventDefault()
              remove(project)
            }}
          >
            <ProjectLabel project={project} />
            {project === selected ? (
              <CheckIcon className="size-4 shrink-0" />
            ) : canRemove ? (
              <TitleTooltip title="Remove from the sidebar" side="right">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  tabIndex={-1}
                  aria-label={`Remove ${formatFolderName(project)} from the sidebar`}
                  className="-my-1 -mr-1 shrink-0 text-muted-foreground opacity-0 group-hover/project:opacity-100 group-data-highlighted/project:opacity-100 [@media(hover:none)]:opacity-100"
                  onMouseUp={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation()
                    remove(project)
                  }}
                >
                  <XIcon />
                </Button>
              </TitleTooltip>
            ) : null}
          </DropdownMenuItem>
        )
      })}
    </MachineProvider>
  )
}

function NoProjectItem({
  isSelected,
  isLast,
  disabled,
  onSelect,
}: {
  isSelected: boolean
  isLast: boolean
  disabled?: boolean
  onSelect: (project: string) => void
}) {
  if (!useMachineFeature(NO_PROJECT_FEATURE)) return null
  return (
    <>
      <DropdownMenuItem
        disabled={disabled}
        onClick={() => onSelect(NO_PROJECT)}
      >
        <ProjectIcon
          project={NO_PROJECT}
          fallback="folder"
          className="text-current"
        />
        <span className="min-w-0 flex-1 truncate">{NO_PROJECT_LABEL}</span>
        {isSelected ? <CheckIcon className="size-4 shrink-0" /> : null}
      </DropdownMenuItem>
      {isLast ? null : <DropdownMenuSeparator />}
    </>
  )
}

function OtherMachineProjectGroup({
  machine,
  onSelect,
}: {
  machine: MachineInfo
  onSelect: (project: string) => void
}) {
  const online = machine.state === "online"
  return (
    <DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuLabel className="flex items-center gap-1.5">
        <ServerIcon className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{machine.label}</span>
        {online ? null : (
          <span className="ml-auto text-xs font-normal">Offline</span>
        )}
      </DropdownMenuLabel>
      <ProjectPickerItems
        machineId={machine.id}
        projects={machine.summary?.projects ?? []}
        disabled={!online}
        onSelect={onSelect}
      />
      {online ? (
        <DropdownMenuItem
          onClick={() =>
            openMachine(machine.id, { action: { type: "add-project" } })
          }
        >
          <FolderPlusIcon className="size-4 shrink-0" aria-hidden="true" />
          <span>Add project on {machine.label}…</span>
        </DropdownMenuItem>
      ) : null}
    </DropdownMenuGroup>
  )
}

type NewAgentComposerBranchCheckoutPayload = {
  branch: string
  create?: boolean
}

export function NewAgentComposerSelectors({
  cwd,
  defaultNewAgentProject,
  projectOptions,
  onCreateAgent,
  onMoveDraftToMachine,
  onOpenAddProjectDialog,
  showsProjectIcon = false,
  viewerContextId,
}: {
  cwd?: string
  defaultNewAgentProject: string
  projectOptions: string[]
  onCreateAgent: (cwdOverride?: string) => void
  onMoveDraftToMachine: (machineId: string, project: string) => void
  onOpenAddProjectDialog: () => void
  showsProjectIcon?: boolean
  viewerContextId: string
}) {
  const machineId = useMachineId()
  const { machines } = useMachines()
  const hasMachineGroups = useHasMachineGroups()
  const thisMachine = machines.find((machine) => machine.id === machineId)
  const otherMachines = hasMachineGroups
    ? machines.filter((machine) => machine.id !== machineId && machine.enabled)
    : []
  const queryClient = useQueryClient()
  const [createBranchOpen, setCreateBranchOpen] = React.useState(false)
  const [createBranchName, setCreateBranchName] = React.useState("")
  const selectedProject = cwd?.trim() || defaultNewAgentProject.trim()
  const hasNoProject = isNoProject(selectedProject)
  const selectedProjectLabel =
    formatFolderName(selectedProject) || "Select project"
  const gitStatusQuery = useQuery({
    ...gitStatusQueryOptions({
      machineId,
      cwd: selectedProject,
      viewerContextId,
    }),
    enabled: Boolean(selectedProject && viewerContextId && !hasNoProject),
    select: (data) => data.gitStatus,
    notifyOnChangeProps: ["data", "isPending", "error"],
  })
  const gitStatus = gitStatusQuery.data
  const branchLabel = gitStatus ? currentBranchLabel(gitStatus) : ""
  const branchQuery = useQuery({
    ...gitBranchesQueryOptions({
      machineId,
      cwd: selectedProject,
      viewerContextId,
    }),
    enabled: Boolean(selectedProject && viewerContextId && gitStatus),
    select: (data) => data.localBranches,
    notifyOnChangeProps: ["data", "isPending", "error"],
  })
  const localBranches = branchQuery.data || []
  const checkoutBranchMutation = useMutation({
    mutationFn: async (payload: NewAgentComposerBranchCheckoutPayload) =>
      await fetchJson<GitActionResponse>(
        buildRequestUrl("/api/git-checkout", {
          machineId,
          contextId: viewerContextId,
        }),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cwd: selectedProject, ...payload }),
        }
      ),
    onSuccess: (_result, payload) => {
      void queryClient.invalidateQueries({
        queryKey: smithQueryKeys.gitStatus(viewerContextId, selectedProject),
      })
      void queryClient.invalidateQueries({
        queryKey: smithQueryKeys.gitBranches(viewerContextId, selectedProject),
      })
      void queryClient.invalidateQueries({
        queryKey: smithQueryKeys.gitFiles(viewerContextId, selectedProject),
      })
      void queryClient.invalidateQueries({
        queryKey: smithQueryKeys.gitCommits(viewerContextId, selectedProject),
      })
      void queryClient.invalidateQueries({
        queryKey: smithQueryKeys.projectFileTree(
          viewerContextId,
          selectedProject
        ),
      })
      void queryClient.invalidateQueries({
        queryKey: smithQueryKeys.gitFileReviews(
          viewerContextId,
          selectedProject
        ),
      })
      setCreateBranchOpen(false)
      setCreateBranchName("")
      toast.success(
        payload.create
          ? `Created and switched to ${payload.branch}`
          : `Switched to ${payload.branch}`
      )
    },
    onError: (error, payload) => {
      toast.error(
        error instanceof Error
          ? error.message
          : payload.create
            ? "Failed to create branch"
            : "Failed to switch branch"
      )
    },
  })

  const createBranch = () => {
    const branch = createBranchName.trim()
    if (!branch || checkoutBranchMutation.isPending) return
    checkoutBranchMutation.mutate({ branch, create: true })
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center justify-start gap-1.5 text-muted-foreground">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              aria-label="Select the project of the new agent"
            />
          }
        >
          {hasNoProject || (showsProjectIcon && selectedProject) ? (
            <ProjectIcon
              key={selectedProject}
              project={selectedProject}
              fallback={hasNoProject ? "folder" : undefined}
              className={hasNoProject ? "text-current" : "size-5 rounded-[5px]"}
            />
          ) : (
            <FolderIcon className="size-4 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">
            {hasMachineGroups ? (
              <span className="opacity-70">
                {thisMachine?.label ?? "This machine"}:
              </span>
            ) : null}
            {selectedProjectLabel}
          </span>
          <ChevronDownIcon className="size-5 shrink-0" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-80">
          <DropdownMenuGroup>
            {hasMachineGroups ? (
              <DropdownMenuLabel>
                {thisMachine?.label ?? "This machine"}
              </DropdownMenuLabel>
            ) : null}
            <ProjectPickerItems
              machineId={machineId}
              projects={projectOptions}
              selected={selectedProject}
              onSelect={onCreateAgent}
            />
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onOpenAddProjectDialog}>
              <FolderPlusIcon className="size-4 shrink-0" aria-hidden="true" />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span>Add project…</span>
                <span className="truncate text-xs text-muted-foreground">
                  Search or paste a path for this new agent.
                </span>
              </div>
            </DropdownMenuItem>
          </DropdownMenuGroup>
          {otherMachines.map((machine) => (
            <OtherMachineProjectGroup
              key={machine.id}
              machine={machine}
              onSelect={(project) => onMoveDraftToMachine(machine.id, project)}
            />
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      {gitStatus && branchLabel ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                aria-label="Select git branch"
                disabled={checkoutBranchMutation.isPending}
              />
            }
          >
            <GitBranchIcon className="size-4 shrink-0" aria-hidden="true" />
            <span className="truncate">{branchLabel}</span>
            {checkoutBranchMutation.isPending ? (
              <Spinner size="md" className="shrink-0" />
            ) : (
              <ChevronDownIcon className="size-5 shrink-0" aria-hidden="true" />
            )}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-80">
            <DropdownMenuItem
              disabled={checkoutBranchMutation.isPending}
              onClick={() => setCreateBranchOpen(true)}
            >
              <GitBranchIcon className="size-4 shrink-0" aria-hidden="true" />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span>Create branch…</span>
                <span className="truncate text-xs text-muted-foreground">
                  Create and switch from the current HEAD.
                </span>
              </div>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {branchQuery.isPending ? (
              <DropdownMenuItem disabled>
                <Spinner />
                Loading branches…
              </DropdownMenuItem>
            ) : localBranches.length > 0 ? (
              localBranches.map((branch) => {
                const trackText = localBranchTrackText(branch)
                return (
                  <DropdownMenuItem
                    key={branch.name}
                    disabled={checkoutBranchMutation.isPending}
                    onClick={() => {
                      if (branch.current) return
                      checkoutBranchMutation.mutate({ branch: branch.name })
                    }}
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate">{branch.name}</span>
                      {trackText || branch.subject ? (
                        <span className="truncate text-xs text-muted-foreground">
                          {[trackText, branch.subject]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      ) : null}
                    </div>
                    {branch.current ? (
                      <CheckIcon className="ml-2 size-4 shrink-0" />
                    ) : null}
                  </DropdownMenuItem>
                )
              })
            ) : (
              <DropdownMenuItem disabled>No local branches.</DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}

      {gitStatus ? (
        <NewAgentWorktreeToggle
          cwd={selectedProject}
          viewerContextId={viewerContextId}
        />
      ) : null}

      <Dialog
        open={createBranchOpen}
        onOpenChange={(open) => {
          setCreateBranchOpen(open)
          if (!open) setCreateBranchName("")
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create branch</DialogTitle>
            <DialogDescription>
              Create a branch in {formatFolderName(selectedProject)} and switch
              to it for the new agent.
            </DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" action={createBranch}>
            <Input
              value={createBranchName}
              onChange={(event) => setCreateBranchName(event.target.value)}
              placeholder="branch-name"
              disabled={checkoutBranchMutation.isPending}
            />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateBranchOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={
                  !createBranchName.trim() || checkoutBranchMutation.isPending
                }
              >
                {checkoutBranchMutation.isPending ? <Spinner /> : null}
                Create branch
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export const AppShellComposerController = React.memo(
  function AppShellComposerController({
    actionsRef,
    composerPanelRef,
    contextUsageStore,
    displaySettingsStore,
    fileInputRef,
    agentStore,
    queueRef,
    store,
    topContent,
    isInCard,
  }: {
    actionsRef: React.RefObject<AppShellComposerActions>
    composerPanelRef: React.RefObject<ComposerPanelHandle | null>
    contextUsageStore: ComposerContextUsageStore
    displaySettingsStore: SmithStore<AppShellDisplaySettingsState>
    fileInputRef: React.RefObject<HTMLInputElement | null>
    agentStore: SmithStore<AgentState>
    queueRef?: React.RefObject<ConversationQueueHandle | null>
    store: SmithStore<AppShellComposerSnapshot>
    topContent?: React.ReactNode
    isInCard?: boolean
  }) {
    const machineId = useMachineId()
    const snapshot = useAppShellComposerSnapshot(store)
    const machineReadOnly = useMachineReadOnly()
    const centerMessages = useSelector(
      displaySettingsStore,
      (settings) => settings.centerMessages
    )
    const snapshotRef = useLatestRef(snapshot)
    const archived = useSelector(
      agentStore,
      (agentState) => Boolean(agentState.archived) && !agentState.draft
    )
    const disabled = snapshot.disabled || archived
    const disabledRef = useLatestRef(disabled)

    const onComposerTextChange = useStableEvent((value: string) => {
      if (disabledRef.current) return
      actionsRef.current.syncComposerDraft(value)
    })
    const onPickImages = useStableEvent(
      (files: FileList | Array<File> | null) => {
        if (disabledRef.current) return
        void actionsRef.current.onPickImages(files)
      }
    )
    const onRemoveComposerLineComment = useStableEvent(
      (...args: Parameters<AppShellComposerActions["removeLineComment"]>) =>
        actionsRef.current.removeLineComment(...args)
    )
    const onShowComposerLineComment = useStableEvent(
      (...args: Parameters<AppShellComposerActions["showLineComment"]>) =>
        actionsRef.current.showLineComment(...args)
    )
    const onRemoveComposerImage = useStableEvent((index: number) => {
      if (disabledRef.current) return
      actionsRef.current.onRemoveComposerImage(index)
    })
    const onSubmitPrompt = useStableEvent(
      (streamingBehavior?: StreamingBehavior) => {
        if (disabledRef.current) return
        void actionsRef.current.submitPrompt(streamingBehavior)
      }
    )
    const onAbort = useStableEvent(() => {
      if (disabledRef.current) return
      void actionsRef.current.abortAgent()
    })
    const onRunBuiltinSlashCommand = useStableEvent(
      (name: string, args: string) => {
        if (disabledRef.current) return
        void actionsRef.current.runBuiltinSlashCommand(name, args)
      }
    )
    const onModelPickerOpenChange = useStableEvent((open: boolean) => {
      actionsRef.current.onModelPickerOpenChange(open)
    })
    const onRefreshModels = useStableEvent(async (force: boolean) => {
      if (disabledRef.current) return
      await actionsRef.current.refreshModels(force)
    })
    const onSelectModel = useStableEvent((key: string) => {
      if (disabledRef.current) return
      void actionsRef.current.setModel(key)
    })
    const onSelectThinkingLevel = useStableEvent((level: string) => {
      if (disabledRef.current) return
      void actionsRef.current.setThinkingLevel(level)
    })
    const requestPathCompletions = useStableEvent(async (prefix: string) => {
      const currentSnapshot = snapshotRef.current
      if (currentSnapshot.disabled) return []

      const response = await fetchJson<PathCompletionsResponse>(
        buildRequestUrl("/api/path-completions", {
          machineId,
          contextId: currentSnapshot.viewerContextId,
          agentId: currentSnapshot.activeAgentId,
        }),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ prefix }),
        }
      )
      return isApiErrorResponse(response) ? [] : response.items
    })
    const requestFileCompletions = useStableEvent(
      async (query: string, isQuotedPrefix: boolean) => {
        const currentSnapshot = snapshotRef.current
        if (currentSnapshot.disabled) return []

        const response = await fetchJson<FileCompletionsResponse>(
          buildRequestUrl("/api/file-completions", {
            machineId,
            contextId: currentSnapshot.viewerContextId,
            agentId: currentSnapshot.activeAgentId,
          }),
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ query, isQuotedPrefix }),
          }
        )
        return isApiErrorResponse(response) ? [] : response.items
      }
    )

    return (
      <ComposerPanel
        ref={composerPanelRef}
        activeAgentId={snapshot.activeAgentId}
        composerLineComments={snapshot.composerLineComments}
        composerImages={snapshot.composerImages}
        composerText={snapshot.composerText}
        composerSkill={snapshot.composerSkill}
        composerSyncNonce={snapshot.composerSyncNonce}
        queueRef={queueRef}
        centerMessages={centerMessages}
        contextUsageStore={contextUsageStore}
        displaySettingsStore={displaySettingsStore}
        agentStore={agentStore}
        isSubmitting={snapshot.isSubmitting}
        isCompacting={snapshot.isCompacting}
        isStreaming={snapshot.isStreaming}
        awaitingFirstTurn={snapshot.awaitingFirstTurn}
        disabled={disabled || machineReadOnly}
        notice={
          archived ? (
            <ArchivedAgentNotice
              onRestore={() => {
                actionsRef.current.restoreCurrentAgent()
              }}
            />
          ) : undefined
        }
        flush={Boolean(topContent)}
        isInCard={isInCard}
        topContent={topContent}
        viewerContextId={snapshot.viewerContextId}
        fileInputRef={fileInputRef}
        onComposerTextChange={onComposerTextChange}
        onPickImages={onPickImages}
        onRemoveComposerLineComment={onRemoveComposerLineComment}
        onShowComposerLineComment={onShowComposerLineComment}
        onRemoveComposerImage={onRemoveComposerImage}
        onSubmitPrompt={onSubmitPrompt}
        onAbort={onAbort}
        onRunBuiltinSlashCommand={onRunBuiltinSlashCommand}
        onModelPickerOpenChange={onModelPickerOpenChange}
        onRefreshModels={onRefreshModels}
        onSelectModel={onSelectModel}
        onSelectThinkingLevel={onSelectThinkingLevel}
        requestPathCompletions={requestPathCompletions}
        requestFileCompletions={requestFileCompletions}
      />
    )
  }
)

function ArchivedAgentNotice({ onRestore }: { onRestore: () => void }) {
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-xl border bg-muted/40 py-1 pr-1 pl-3 text-xs text-muted-foreground">
      <ArchiveIcon className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">This agent is archived.</span>
      <Button size="xs" variant="outline" onClick={onRestore}>
        Restore
      </Button>
    </div>
  )
}
