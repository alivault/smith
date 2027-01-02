import * as React from "react"
import { AsyncDebouncer } from "@tanstack/pacer"
import { FolderPlusIcon, ServerIcon } from "lucide-react"

import {
  directoryInputLooksLikePath,
  formatDirectoryDisplayPath,
  machinesToSearch,
  machinesWithPath,
  projectGroups,
  typedFolders,
  type FolderMachine,
  type MachineFolder,
  type MachinePathCheck,
  type TypedFolder,
} from "@/features/smith/add-project-model"
import { ProjectLabel } from "@/features/smith/project-icon"

import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer"
import { Kbd } from "@/components/ui/kbd"
import { useIsMobile } from "@/hooks/use-mobile"
import { settle } from "@/lib/settle"
import { MachineProvider } from "@/lib/smith/machine-context"

import { useLatestRef } from "./app-shell-common"

function splitDisplayPath(value: string) {
  if (!value) return { leading: "", trailing: "" }

  const trimmed = value.replace(/[\\/]+$/, "")
  if (!trimmed) {
    return { leading: "", trailing: value }
  }

  const suffix = value.slice(trimmed.length)
  const separatorIndex = Math.max(
    trimmed.lastIndexOf("/"),
    trimmed.lastIndexOf("\\")
  )

  if (separatorIndex < 0 || separatorIndex === trimmed.length - 1) {
    return { leading: "", trailing: `${trimmed}${suffix}` }
  }

  return {
    leading: trimmed.slice(0, separatorIndex + 1),
    trailing: `${trimmed.slice(separatorIndex + 1)}${suffix}`,
  }
}

function DirectoryPathLabel({
  path,
  prefix,
}: {
  path: string
  prefix?: React.ReactNode
}) {
  const displayPath = formatDirectoryDisplayPath(path)
  const { leading, trailing } = splitDisplayPath(displayPath)

  return (
    <span className="flex min-w-0 items-center text-foreground">
      {prefix ? <span className="shrink-0 font-medium">{prefix}</span> : null}
      {leading ? (
        <span className="truncate text-muted-foreground">{leading}</span>
      ) : null}
      <span className="shrink-0 font-medium">{trailing || displayPath}</span>
    </span>
  )
}

function FooterKbd({ children }: { children: React.ReactNode }) {
  return <Kbd>{children}</Kbd>
}

type FolderLoader = (
  input: string,
  machineIds: ReadonlyArray<string>,
  add: (folders: Array<MachineFolder>) => void
) => Promise<void>

function createFolderDebouncer(key: string, wait: number) {
  return new AsyncDebouncer<
    (
      input: string,
      machineIds: ReadonlyArray<string>,
      add: (folders: Array<MachineFolder>) => void,
      load: FolderLoader | undefined
    ) => Promise<void>
  >(
    async (input, machineIds, add, load) => {
      await load?.(input, machineIds, add)
    },
    { key, wait }
  )
}

async function firstFolder(
  load: FolderLoader,
  input: string,
  machineIds: ReadonlyArray<string>
) {
  const folders: Array<MachineFolder> = []
  await load(input, machineIds, (items) => folders.push(...items))
  return machineIds
    .flatMap((id) => folders.filter(({ machineId }) => machineId === id))
    .find((item) => item.isDirectory && item.value.trim() !== input)
}

const pathCompletionCommandValue = (item: MachineFolder) =>
  `path-completion ${item.machineId} ${item.value}`

const directorySearchCommandValue = (item: MachineFolder) =>
  `directory-search ${item.machineId} ${item.value}`

const projectCommandValue = (machineId: string, project: string) =>
  `project ${machineId} ${project}`

const TYPED_FOLDER_PREFIX = "typed "

const typedFolderCommandValue = (
  { machine, state }: TypedFolder,
  path: string
) => `${TYPED_FOLDER_PREFIX}${state} ${machine.id} ${path}`

function directoryCompletionInputValue(path: string) {
  const displayPath = formatDirectoryDisplayPath(path)
  return displayPath.endsWith("/") ? displayPath : `${displayPath}/`
}

const withoutEndSlash = (path: string) =>
  formatDirectoryDisplayPath(path).replace(/\/+$/, "")

export type ProjectPathSelectOptions = { create?: boolean }

type DirectoryPathChecker = (
  path: string,
  machineIds: ReadonlyArray<string>
) => Promise<Array<MachinePathCheck>>

function createPathCheckDebouncer(key: string, wait: number) {
  return new AsyncDebouncer<
    (
      input: string,
      machineIds: ReadonlyArray<string>,
      check: DirectoryPathChecker | undefined
    ) => Promise<Array<MachinePathCheck>>
  >(
    async (input, machineIds, check) =>
      check ? await check(input, machineIds) : [],
    { key, wait }
  )
}

async function loadDebouncedPathCheck(
  debouncer: ReturnType<typeof createPathCheckDebouncer>,
  input: string,
  machineIds: ReadonlyArray<string>,
  check: DirectoryPathChecker | undefined
): Promise<Array<MachinePathCheck> | undefined> {
  return await debouncer.maybeExecute(input, machineIds, check)
}

export type AppShellAddProjectDialogHandle = {
  open: () => void
  close: () => void
  isOpen: () => boolean
}

type AddProjectDialogState = {
  pathCompletionItems: Array<MachineFolder>
  pathCompletionLoading: boolean
  directorySearchItems: Array<MachineFolder>
  directorySearchLoading: boolean
  pathCheck: { input: string; result: Array<MachinePathCheck> } | null
  selectedCommandValue: string
}

type AddProjectDialogAction =
  | { type: "pathCompletionsStarted" }
  | { type: "pathCompletionsAdded"; items: Array<MachineFolder> }
  | { type: "pathCompletionsFinished" }
  | { type: "pathCompletionsReset" }
  | { type: "directorySearchStarted" }
  | { type: "directorySearchAdded"; items: Array<MachineFolder> }
  | { type: "directorySearchFinished" }
  | { type: "directorySearchReset" }
  | {
      type: "pathCheckFinished"
      input: string
      result: Array<MachinePathCheck>
    }
  | { type: "pathCheckReset" }
  | { type: "selectedCommandValueChanged"; value: string }

const initialAddProjectDialogState: AddProjectDialogState = {
  pathCompletionItems: [],
  pathCompletionLoading: false,
  directorySearchItems: [],
  directorySearchLoading: false,
  pathCheck: null,
  selectedCommandValue: "",
}

function addProjectDialogReducer(
  state: AddProjectDialogState,
  action: AddProjectDialogAction
): AddProjectDialogState {
  switch (action.type) {
    case "pathCompletionsStarted":
      return {
        ...state,
        pathCompletionLoading: true,
        pathCompletionItems: [],
      }
    case "pathCompletionsAdded":
      return {
        ...state,
        pathCompletionItems: [...state.pathCompletionItems, ...action.items],
      }
    case "pathCompletionsFinished":
      return { ...state, pathCompletionLoading: false }
    case "pathCompletionsReset":
      if (
        !state.pathCompletionLoading &&
        state.pathCompletionItems.length === 0
      ) {
        return state
      }

      return {
        ...state,
        pathCompletionLoading: false,
        pathCompletionItems: [],
      }
    case "directorySearchStarted":
      return {
        ...state,
        directorySearchLoading: true,
        directorySearchItems: [],
      }
    case "directorySearchAdded":
      return {
        ...state,
        directorySearchItems: [...state.directorySearchItems, ...action.items],
        selectedCommandValue:
          action.items.length > 0 &&
          state.selectedCommandValue.startsWith(TYPED_FOLDER_PREFIX)
            ? ""
            : state.selectedCommandValue,
      }
    case "directorySearchFinished":
      return { ...state, directorySearchLoading: false }
    case "directorySearchReset":
      if (
        !state.directorySearchLoading &&
        state.directorySearchItems.length === 0
      ) {
        return state
      }

      return {
        ...state,
        directorySearchLoading: false,
        directorySearchItems: [],
      }
    case "pathCheckFinished":
      return {
        ...state,
        pathCheck: { input: action.input, result: action.result },
      }
    case "pathCheckReset":
      return state.pathCheck ? { ...state, pathCheck: null } : state
    case "selectedCommandValueChanged":
      return state.selectedCommandValue === action.value
        ? state
        : { ...state, selectedCommandValue: action.value }
    default:
      return state
  }
}

type AppShellAddProjectDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  directoryInput: string
  onDirectoryInputChange: (value: string) => void
  machines: ReadonlyArray<FolderMachine>
  useForMoveAgent?: boolean
  onSelectFolder: (
    machineId: string,
    path: string,
    options?: ProjectPathSelectOptions
  ) => void
  onRequestPathCompletions?: FolderLoader
  onSearchDirectories?: FolderLoader
  onCheckPath?: DirectoryPathChecker
}

const DIALOG_DESCRIPTION = "Search projects and folders, or paste a path."

function AppShellAddProjectDialog(props: AppShellAddProjectDialogProps) {
  return useAppShellAddProjectDialogView(props)
}

function useAppShellAddProjectDialogView({
  open,
  onOpenChange,
  directoryInput,
  onDirectoryInputChange,
  machines,
  useForMoveAgent = false,
  onSelectFolder,
  onRequestPathCompletions,
  onSearchDirectories,
  onCheckPath,
}: AppShellAddProjectDialogProps) {
  const isMobile = useIsMobile()
  const directoryInputRef = useLatestRef(directoryInput)
  const pathCompletionRequestIdRef = React.useRef(0)
  const directorySearchRequestIdRef = React.useRef(0)
  const requestPathCompletionsRef = useLatestRef(onRequestPathCompletions)
  const searchDirectoriesRef = useLatestRef(onSearchDirectories)
  const checkPathRef = useLatestRef(onCheckPath)
  const pathCheckRequestIdRef = React.useRef(0)
  const [state, dispatch] = React.useReducer(
    addProjectDialogReducer,
    initialAddProjectDialogState
  )
  const {
    pathCompletionItems: allPathCompletionItems,
    pathCompletionLoading,
    directorySearchItems,
    directorySearchLoading,
    pathCheck,
    selectedCommandValue,
  } = state
  const [pathCompletionDebouncer] = React.useState(() =>
    createFolderDebouncer("smith.add-project.path-completions", 80)
  )
  const [directorySearchDebouncer] = React.useState(() =>
    createFolderDebouncer("smith.add-project.directory-search", 120)
  )
  const [pathCheckDebouncer] = React.useState(() =>
    createPathCheckDebouncer("smith.add-project.path-check", 80)
  )
  const directoryQuery = directoryInput.trim()
  const hasMachineNames = machines.length > 1
  const matchingProjects = projectGroups(machines, directoryQuery)
  const hasDirectoryMatches = matchingProjects.length > 0
  const shownPaths = new Set(
    matchingProjects.flatMap(({ machine, projects }) =>
      projects.map((project) => `${machine.id} ${withoutEndSlash(project)}`)
    )
  )
  const pathCompletionItems = allPathCompletionItems.filter(
    ({ machineId, value }) =>
      !shownPaths.has(`${machineId} ${withoutEndSlash(value)}`)
  )
  const queryLooksLikePath = directoryInputLooksLikePath(directoryQuery)
  const pathMachineIds = machinesWithPath(machines, directoryQuery).join()
  const searchMachineIds = machinesToSearch(machines, directoryQuery).join()
  const shouldShowPathCompletions = Boolean(
    pathMachineIds && onRequestPathCompletions
  )
  const shouldShowDirectorySearch = Boolean(
    searchMachineIds && onSearchDirectories
  )
  const hasPathCompletionResults =
    shouldShowPathCompletions &&
    (pathCompletionLoading || pathCompletionItems.length > 0)
  const hasDirectorySearchResults =
    shouldShowDirectorySearch &&
    (directorySearchLoading || directorySearchItems.length > 0)
  const shouldCheckTypedPath = Boolean(pathMachineIds && onCheckPath)
  const { folders: typed, isProject: typedIsProject } = typedFolders(
    machines,
    directoryQuery,
    shouldCheckTypedPath && pathCheck?.input === directoryQuery
      ? pathCheck.result
      : undefined
  )
  const typedExists = typed.some((folder) => folder.state === "add")
  const typedFirst =
    queryLooksLikePath &&
    !typedIsProject &&
    (typedExists || !hasDirectoryMatches)
  const hasDirectoryResults =
    typed.length > 0 ||
    hasDirectoryMatches ||
    hasPathCompletionResults ||
    hasDirectorySearchResults
  const typedFolderVerb = (state: TypedFolder["state"]) =>
    [
      state === "create" ? "Create" : useForMoveAgent ? "Move to" : "Add",
      state === "create" && useForMoveAgent ? "and move to" : "",
    ]
      .filter(Boolean)
      .join(" ")
  const dialogTitle = useForMoveAgent ? "Move agent" : "Add project"

  React.useEffect(() => {
    if (open) dispatch({ type: "selectedCommandValueChanged", value: "" })
  }, [open])

  React.useEffect(() => {
    if (!shouldShowPathCompletions) {
      pathCompletionRequestIdRef.current += 1
      pathCompletionDebouncer.cancel()
      dispatch({ type: "pathCompletionsReset" })
      return
    }

    const requestedPrefix = directoryQuery
    const requestId = pathCompletionRequestIdRef.current + 1
    pathCompletionRequestIdRef.current = requestId
    dispatch({ type: "pathCompletionsStarted" })

    const load = async () => {
      const result = await settle(
        pathCompletionDebouncer.maybeExecute(
          requestedPrefix,
          pathMachineIds.split(","),
          (items) => {
            if (requestId !== pathCompletionRequestIdRef.current) return
            dispatch({
              type: "pathCompletionsAdded",
              items: items.filter(
                (item) =>
                  item.isDirectory && item.value.trim() !== requestedPrefix
              ),
            })
          },
          requestPathCompletionsRef.current
        )
      )
      if (!result.ok) {
        if (requestId === pathCompletionRequestIdRef.current) {
          dispatch({ type: "pathCompletionsReset" })
        }
        return
      }
      if (
        requestId !== pathCompletionRequestIdRef.current ||
        directoryInputRef.current.trim() !== requestedPrefix
      ) {
        return
      }

      dispatch({ type: "pathCompletionsFinished" })
    }

    void load()
  }, [
    directoryQuery,
    pathCompletionDebouncer,
    pathMachineIds,
    shouldShowPathCompletions,
  ])

  React.useEffect(() => {
    if (!shouldShowDirectorySearch) {
      directorySearchRequestIdRef.current += 1
      directorySearchDebouncer.cancel()
      dispatch({ type: "directorySearchReset" })
      return
    }

    const requestedQuery = directoryQuery
    const requestId = directorySearchRequestIdRef.current + 1
    directorySearchRequestIdRef.current = requestId
    dispatch({ type: "directorySearchStarted" })

    const load = async () => {
      const result = await settle(
        directorySearchDebouncer.maybeExecute(
          requestedQuery,
          searchMachineIds.split(","),
          (items) => {
            if (requestId !== directorySearchRequestIdRef.current) return
            dispatch({
              type: "directorySearchAdded",
              items: items.filter((item) => item.isDirectory),
            })
          },
          searchDirectoriesRef.current
        )
      )
      if (!result.ok) {
        if (requestId === directorySearchRequestIdRef.current) {
          dispatch({ type: "directorySearchReset" })
        }
        return
      }
      if (
        requestId !== directorySearchRequestIdRef.current ||
        directoryInputRef.current.trim() !== requestedQuery
      ) {
        return
      }

      dispatch({ type: "directorySearchFinished" })
    }

    void load()
  }, [
    directoryQuery,
    directorySearchDebouncer,
    searchMachineIds,
    shouldShowDirectorySearch,
  ])

  React.useEffect(() => {
    if (!shouldCheckTypedPath) {
      pathCheckRequestIdRef.current += 1
      pathCheckDebouncer.cancel()
      dispatch({ type: "pathCheckReset" })
      return
    }

    const requestedPath = directoryQuery
    const requestId = pathCheckRequestIdRef.current + 1
    pathCheckRequestIdRef.current = requestId

    const load = async () => {
      const result = await settle(
        loadDebouncedPathCheck(
          pathCheckDebouncer,
          requestedPath,
          pathMachineIds.split(","),
          checkPathRef.current
        )
      )
      if (requestId !== pathCheckRequestIdRef.current) return
      if (!result.ok || !result.value) {
        dispatch({ type: "pathCheckReset" })
        return
      }
      if (directoryInputRef.current.trim() !== requestedPath) return

      dispatch({
        type: "pathCheckFinished",
        input: requestedPath,
        result: result.value,
      })
    }

    void load()
  }, [directoryQuery, pathCheckDebouncer, pathMachineIds, shouldCheckTypedPath])

  React.useEffect(
    () => () => {
      pathCheckDebouncer.cancel()
      pathCheckDebouncer.abort()
      pathCompletionDebouncer.cancel()
      pathCompletionDebouncer.abort()
      directorySearchDebouncer.cancel()
      directorySearchDebouncer.abort()
    },
    [directorySearchDebouncer, pathCheckDebouncer, pathCompletionDebouncer]
  )

  const machineHeading = (machine: FolderMachine) =>
    hasMachineNames ? (
      <span className="flex items-center gap-1.5">
        <ServerIcon className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{machine.label}</span>
        {machine.online ? null : <span className="ml-auto">Offline</span>}
      </span>
    ) : undefined
  const folderGroups = (
    items: Array<MachineFolder>,
    loadingLabel: string | undefined,
    commandValue: (item: MachineFolder) => string
  ) => (
    <>
      {machines.map((machine) => {
        const folders = items.filter(
          ({ machineId }) => machineId === machine.id
        )
        return folders.length > 0 ? (
          <MachineProvider key={machine.id} machineId={machine.id}>
            <CommandGroup
              heading={
                hasMachineNames ? `Folders on ${machine.label}` : "Folders"
              }
            >
              {folders.map((folder) => (
                <CommandItem
                  key={folder.value}
                  value={commandValue(folder)}
                  onSelect={() => onSelectFolder(machine.id, folder.value)}
                >
                  <ProjectLabel project={folder.value} />
                </CommandItem>
              ))}
            </CommandGroup>
          </MachineProvider>
        ) : null
      })}
      {loadingLabel && items.length === 0 ? (
        <CommandGroup heading="Folders">
          <CommandItem value="folders:loading" disabled>
            {loadingLabel}
          </CommandItem>
        </CommandGroup>
      ) : null}
    </>
  )
  const inMachineOrder = (items: Array<MachineFolder>) =>
    machines.flatMap(({ id }) =>
      items.filter(({ machineId }) => machineId === id)
    )

  const pathCompletionsGroup = hasPathCompletionResults
    ? folderGroups(
        pathCompletionItems,
        pathCompletionLoading ? "Loading directories…" : undefined,
        pathCompletionCommandValue
      )
    : null
  const directorySearchGroup = hasDirectorySearchResults
    ? folderGroups(
        directorySearchItems,
        directorySearchLoading ? "Searching directories…" : undefined,
        directorySearchCommandValue
      )
    : null

  const typedGroup =
    typed.length > 0 ? (
      <CommandGroup>
        {typed.map((folder) => {
          const { machine, state: folderState, reason } = folder
          return (
            <CommandItem
              key={machine.id}
              value={typedFolderCommandValue(folder, directoryQuery)}
              disabled={folderState === "blocked"}
              onSelect={() =>
                onSelectFolder(
                  machine.id,
                  directoryQuery,
                  folderState === "create" ? { create: true } : undefined
                )
              }
            >
              <FolderPlusIcon className="size-4 shrink-0 text-muted-foreground" />
              <DirectoryPathLabel
                path={directoryQuery}
                prefix={<>{typedFolderVerb(folderState)}&nbsp;</>}
              />
              {folderState === "blocked" ? (
                <span className="min-w-0 flex-1 text-xs text-muted-foreground">
                  {reason || "Smith cannot use this folder."}
                </span>
              ) : hasMachineNames ? (
                <span className="shrink-0 text-xs text-muted-foreground">
                  {machine.label}
                </span>
              ) : null}
            </CommandItem>
          )
        })}
      </CommandGroup>
    ) : null

  const typedCommandValues = typed
    .filter((folder) => folder.state !== "blocked")
    .map((folder) => typedFolderCommandValue(folder, directoryQuery))
  const pathCompletionCommandValues = inMachineOrder(pathCompletionItems).map(
    pathCompletionCommandValue
  )
  const commandValues = [
    ...(hasDirectoryMatches ? [] : pathCompletionCommandValues),
    ...(typedFirst ? typedCommandValues : []),
    ...matchingProjects.flatMap(({ machine, projects }) =>
      machine.online
        ? projects.map((project) => projectCommandValue(machine.id, project))
        : []
    ),
    ...(hasDirectoryMatches ? pathCompletionCommandValues : []),
    ...inMachineOrder(directorySearchItems).map(directorySearchCommandValue),
    ...(typedFirst ? [] : typedCommandValues),
  ]

  React.useEffect(() => {
    if (selectedCommandValue && commandValues.includes(selectedCommandValue)) {
      return
    }

    dispatch({
      type: "selectedCommandValueChanged",
      value: commandValues[0] || "",
    })
  }, [commandValues, selectedCommandValue])

  const selectedPathCompletionItem = pathCompletionItems.find(
    (item) => pathCompletionCommandValue(item) === selectedCommandValue
  )
  const selectedDirectorySearchItem = directorySearchItems.find(
    (item) => directorySearchCommandValue(item) === selectedCommandValue
  )

  const completeDirectoryInput = async () => {
    const complete = (value: string) => {
      onDirectoryInputChange(value)
    }
    const selectedProject = matchingProjects
      .flatMap(({ machine, projects }) =>
        projects.map((project) => ({ machine, project }))
      )
      .find(
        ({ machine, project }) =>
          projectCommandValue(machine.id, project) === selectedCommandValue
      )?.project
    if (selectedProject)
      return complete(directoryCompletionInputValue(selectedProject))
    if (selectedPathCompletionItem)
      return complete(selectedPathCompletionItem.value)
    if (selectedDirectorySearchItem)
      return complete(
        directoryCompletionInputValue(selectedDirectorySearchItem.value)
      )

    const currentInput = directoryInputRef.current.trim()
    const isPath = directoryInputLooksLikePath(currentInput)
    const load = isPath ? onRequestPathCompletions : onSearchDirectories
    const machineIds = isPath
      ? machinesWithPath(machines, currentInput)
      : machinesToSearch(machines, currentInput)
    if (!currentInput || !load || machineIds.length === 0) return

    const requestIdRef = isPath
      ? pathCompletionRequestIdRef
      : directorySearchRequestIdRef
    const requestId = requestIdRef.current + 1
    requestIdRef.current = requestId
    const result = await settle(firstFolder(load, currentInput, machineIds))
    if (
      !result.ok ||
      !result.value ||
      requestId !== requestIdRef.current ||
      directoryInputRef.current.trim() !== currentInput
    )
      return
    complete(
      isPath
        ? result.value.value
        : directoryCompletionInputValue(result.value.value)
    )
  }

  const handleDirectoryInputKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>
  ) => {
    if (
      event.key !== "Tab" ||
      event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      (!onRequestPathCompletions && !onSearchDirectories) ||
      !directoryInput.trim()
    ) {
      return
    }

    event.preventDefault()
    void completeDirectoryInput()
  }

  const directoryPicker = (
    <Command
      shouldFilter={false}
      loop
      value={selectedCommandValue}
      onValueChange={(value) => {
        dispatch({ type: "selectedCommandValueChanged", value })
      }}
      className="min-h-0 flex-1 rounded-lg"
    >
      <CommandInput
        value={directoryInput}
        onValueChange={onDirectoryInputChange}
        onKeyDown={handleDirectoryInputKeyDown}
        placeholder="Search or paste a path"
        className="text-base md:text-sm"
      />
      <CommandList className="max-h-none min-h-0 flex-1 md:max-h-[min(70vh,32rem)] md:flex-none">
        {!hasDirectoryResults ? (
          <CommandEmpty>
            {directoryQuery
              ? "No directories found. Type or paste a path to add it."
              : "No recent or discovered projects yet."}
          </CommandEmpty>
        ) : null}
        {hasDirectoryMatches ? null : pathCompletionsGroup}
        {typedFirst ? typedGroup : null}
        {matchingProjects.map(({ machine, projects, isLast }) => (
          <MachineProvider
            key={`${machine.id} ${isLast}`}
            machineId={machine.id}
          >
            <CommandGroup
              heading={
                isLast
                  ? `Other folders on ${machine.label}`
                  : (machineHeading(machine) ??
                    (hasPathCompletionResults ? "Projects" : undefined))
              }
            >
              {projects.map((project) => (
                <CommandItem
                  key={project}
                  value={projectCommandValue(machine.id, project)}
                  disabled={!machine.online}
                  onSelect={() => onSelectFolder(machine.id, project)}
                >
                  <ProjectLabel project={project} />
                </CommandItem>
              ))}
            </CommandGroup>
          </MachineProvider>
        ))}
        {hasDirectoryMatches ? pathCompletionsGroup : null}
        {directorySearchGroup}
        {typedFirst ? null : typedGroup}
      </CommandList>
      <div className="hidden flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/70 px-3 py-2 text-xs text-muted-foreground md:flex">
        <span className="inline-flex items-center gap-1">
          <FooterKbd>↑↓</FooterKbd> Navigate
        </span>
        <span className="inline-flex items-center gap-1">
          <FooterKbd>Enter</FooterKbd> Select
        </span>
        {onRequestPathCompletions || onSearchDirectories ? (
          <span className="inline-flex items-center gap-1">
            <FooterKbd>Tab</FooterKbd> Complete
          </span>
        ) : null}
        <span className="inline-flex items-center gap-1">
          <FooterKbd>Esc</FooterKbd> Close
        </span>
      </div>
    </Command>
  )

  if (isMobile) {
    return (
      <Drawer open={open} onOpenChange={onOpenChange} autoFocus={false}>
        <DrawerContent className="max-h-[90svh] overflow-hidden">
          <DrawerHeader>
            <DrawerTitle>{dialogTitle}</DrawerTitle>
            <DrawerDescription className="sr-only">
              {DIALOG_DESCRIPTION}
            </DrawerDescription>
          </DrawerHeader>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 pb-4">
            {directoryPicker}
          </div>
        </DrawerContent>
      </Drawer>
    )
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title={dialogTitle}
      description={DIALOG_DESCRIPTION}
      className="sm:max-w-2xl"
      initialFocus
    >
      {directoryPicker}
    </CommandDialog>
  )
}
type AppShellAddProjectDialogControllerProps = {
  ref?: React.Ref<AppShellAddProjectDialogHandle>
  openStateRef?: React.RefObject<boolean>
  machines: ReadonlyArray<FolderMachine>
  useForMoveAgent?: boolean
  onSelectFolder: (
    machineId: string,
    path: string,
    options?: ProjectPathSelectOptions
  ) => Promise<boolean | string | void> | boolean | string | void
  onRequestPathCompletions?: FolderLoader
  onSearchDirectories?: FolderLoader
  onCheckPath?: DirectoryPathChecker
}

export function AppShellAddProjectDialogController({
  ref,
  openStateRef,
  machines,
  useForMoveAgent,
  onSelectFolder,
  onRequestPathCompletions,
  onSearchDirectories,
  onCheckPath,
}: AppShellAddProjectDialogControllerProps) {
  const [open, setOpen] = React.useState(false)
  const [directoryInput, setDirectoryInput] = React.useState("")
  const openRef = React.useRef(open)

  const setOpenState = (nextOpen: boolean) => {
    openRef.current = nextOpen
    if (openStateRef) {
      openStateRef.current = nextOpen
    }
    setOpen(nextOpen)
  }

  const selectFolder = async (
    machineId: string,
    path: string,
    options?: ProjectPathSelectOptions
  ) => {
    const success = await onSelectFolder(machineId, path, options)
    if (success === false) return

    setDirectoryInput("")
    setOpenState(false)
  }

  React.useImperativeHandle(
    ref,
    () => ({
      open: () => {
        setDirectoryInput("")
        setOpenState(true)
      },
      close: () => {
        setOpenState(false)
      },
      isOpen: () => openRef.current,
    }),
    []
  )

  return (
    <AppShellAddProjectDialog
      open={open}
      onOpenChange={setOpenState}
      directoryInput={directoryInput}
      onDirectoryInputChange={setDirectoryInput}
      machines={machines}
      useForMoveAgent={useForMoveAgent}
      onSelectFolder={(machineId, path, options) => {
        void selectFolder(machineId, path, options)
      }}
      onRequestPathCompletions={onRequestPathCompletions}
      onSearchDirectories={onSearchDirectories}
      onCheckPath={onCheckPath}
    />
  )
}
