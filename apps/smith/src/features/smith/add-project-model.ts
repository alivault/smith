import type { CompletionItem } from "@/lib/smith/api"

export type FolderMachine = {
  id: string
  label: string
  online: boolean
  projects: ReadonlyArray<string>
  hiddenUntilSearched: ReadonlyArray<string>
  listedLast?: ReadonlyArray<string>
}

export type ProjectGroup = {
  machine: FolderMachine
  projects: Array<string>
  isLast: boolean
}

export type MachineFolder = CompletionItem & { machineId: string }

export type DirectoryPathCheck = {
  exists: boolean
  canCreate: boolean
  reason?: string
}

export type MachinePathCheck = DirectoryPathCheck & { machineId: string }

export type TypedFolder = {
  machine: FolderMachine
  state: "add" | "create" | "blocked"
  reason?: string
}

export function formatDirectoryDisplayPath(value: string) {
  const path = value.trim()
  if (!path) return value

  const displayPath = path
    .replace(/^\/Users\/[^/]+(?=\/|$)/, "~")
    .replace(/^\/home\/[^/]+(?=\/|$)/, "~")

  return displayPath === "~" ? "~/" : displayPath
}

function normalizeDirectorySearchText(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
}

function directoryMatchesQuery(directoryPath: string, query: string) {
  const normalizedQuery = query.trim().toLowerCase()
  if (!normalizedQuery) return true

  const displayPath = formatDirectoryDisplayPath(directoryPath)
  const normalizedSearchQuery = normalizeDirectorySearchText(query)

  return (
    directoryPath.toLowerCase().includes(normalizedQuery) ||
    displayPath.toLowerCase().includes(normalizedQuery) ||
    normalizeDirectorySearchText(directoryPath).includes(
      normalizedSearchQuery
    ) ||
    normalizeDirectorySearchText(displayPath).includes(normalizedSearchQuery)
  )
}

function hasProjectAt(machine: FolderMachine, path: string) {
  const wanted = path.trim().toLowerCase()
  return machine.projects.some(
    (project) =>
      project.trim().toLowerCase() === wanted ||
      formatDirectoryDisplayPath(project).trim().toLowerCase() === wanted
  )
}

export function directoryInputLooksLikePath(value: string) {
  const input = value.trim()
  return (
    input.startsWith("~") ||
    input.startsWith(".") ||
    input.startsWith("/") ||
    input.includes("/") ||
    input.includes("\\")
  )
}

export function projectGroups(
  machines: ReadonlyArray<FolderMachine>,
  query: string
): Array<ProjectGroup> {
  const groups = (isLast: boolean) =>
    machines.map((machine) => ({
      machine,
      isLast,
      projects: machine.projects.filter(
        (project) =>
          Boolean(machine.listedLast?.includes(project)) === isLast &&
          (query || !machine.hiddenUntilSearched.includes(project)) &&
          directoryMatchesQuery(project, query)
      ),
    }))
  return [...groups(false), ...groups(true)].filter(
    ({ projects }) => projects.length > 0
  )
}

export function machinesToSearch(
  machines: ReadonlyArray<FolderMachine>,
  query: string
) {
  if (!query || directoryInputLooksLikePath(query)) return []
  const withProjects = projectGroups(machines, query).map(
    ({ machine }) => machine.id
  )
  return machines
    .filter(({ id, online }) => online && !withProjects.includes(id))
    .map(({ id }) => id)
}

export function machinesWithPath(
  machines: ReadonlyArray<FolderMachine>,
  query: string
) {
  if (!directoryInputLooksLikePath(query)) return []
  const isSamePlaceEverywhere = /^[~/]/.test(query.trim())
  return machines
    .filter(({ online }, index) =>
      isSamePlaceEverywhere ? online : index === 0
    )
    .map(({ id }) => id)
}

export function typedFolders(
  machines: ReadonlyArray<FolderMachine>,
  query: string,
  checks: ReadonlyArray<MachinePathCheck> | undefined
): { folders: Array<TypedFolder>; isProject: boolean } {
  const online = machines.filter((machine) => machine.online)
  const isProject = online.some((machine) => hasProjectAt(machine, query))
  const current = machines[0]
  if (!query || !current) return { folders: [], isProject }
  if (!checks?.length)
    return {
      folders: isProject ? [] : [{ machine: current, state: "add" }],
      isProject,
    }

  const checked = online.flatMap((machine) => {
    const check = checks.find(({ machineId }) => machineId === machine.id)
    return check && !hasProjectAt(machine, query) ? [{ machine, check }] : []
  })
  const existing = checked.filter(({ check }) => check.exists)
  if (existing.length > 0 || isProject)
    return {
      folders: existing.map(({ machine }) => ({ machine, state: "add" })),
      isProject,
    }
  const creatable = checked.filter(({ check }) => check.canCreate)
  if (creatable.length > 0)
    return {
      folders: creatable.map(({ machine }) => ({ machine, state: "create" })),
      isProject,
    }
  return {
    folders: checked.slice(0, 1).map(({ machine, check }) => ({
      machine,
      state: "blocked",
      reason: check.reason,
    })),
    isProject,
  }
}
