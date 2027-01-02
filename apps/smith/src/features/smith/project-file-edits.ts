import {
  createSmithStore,
  setStoreState,
  shallow,
  useSelector,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"

export type ProjectFileEdit = {
  cwd: string
  path: string
  baseContent: string
  baseVersion: string
  draft: string
  revision: number
}

type ProjectFileEditsState = Record<string, ProjectFileEdit>

const stores = new Map<string, SmithStore<ProjectFileEditsState>>()

function editStore(machineId: string) {
  let store = stores.get(machineId)
  if (!store) {
    store = createSmithStore<ProjectFileEditsState>({})
    stores.set(machineId, store)
  }
  return store
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", (event) => {
    if (hasDirtyProjectFiles()) event.preventDefault()
  })
}

const editKey = (cwd: string, path: string) => `${cwd}\u0000${path}`

export function isProjectFileEditDirty(edit: ProjectFileEdit | undefined) {
  return Boolean(edit && edit.draft !== edit.baseContent)
}

export function useProjectFileEdit(
  machineId: string,
  cwd: string,
  path: string
): ProjectFileEdit | undefined {
  return useSelector(editStore(machineId), (state) => state[editKey(cwd, path)])
}

export function getProjectFileEdit(
  machineId: string,
  cwd: string,
  path: string
): ProjectFileEdit | undefined {
  return editStore(machineId).state[editKey(cwd, path)]
}

export function useDirtyProjectFilePaths(machineId: string, cwd: string) {
  return useSelector(editStore(machineId), (state) => dirtyPaths(state, cwd), {
    compare: shallow,
  })
}

function dirtyPaths(state: ProjectFileEditsState, cwd: string) {
  return Object.values(state)
    .filter((edit) => edit.cwd === cwd && isProjectFileEditDirty(edit))
    .map((edit) => edit.path)
    .sort()
}

export function getDirtyProjectFilePaths(machineId: string, cwd: string) {
  return dirtyPaths(editStore(machineId).state, cwd)
}

export function hasDirtyProjectFiles() {
  for (const store of stores.values())
    if (Object.values(store.state).some(isProjectFileEditDirty)) return true
  return false
}

function updateEdit(
  machineId: string,
  cwd: string,
  path: string,
  update: (edit: ProjectFileEdit | undefined) => ProjectFileEdit | undefined
) {
  const key = editKey(cwd, path)
  setStoreState(editStore(machineId), (state) => {
    const current = state[key]
    const next = update(current)
    if (next === current) return state
    if (!next) {
      const { [key]: _removed, ...rest } = state
      return rest
    }
    return { ...state, [key]: next }
  })
}

export function startProjectFileEdit(
  machineId: string,
  file: { cwd: string; path: string; content: string; version: string }
) {
  updateEdit(
    machineId,
    file.cwd,
    file.path,
    (current) =>
      current ?? {
        cwd: file.cwd,
        path: file.path,
        baseContent: file.content,
        baseVersion: file.version,
        draft: file.content,
        revision: 0,
      }
  )
}

export function setProjectFileDraft(
  machineId: string,
  cwd: string,
  path: string,
  draft: string
) {
  updateEdit(machineId, cwd, path, (current) =>
    current && current.draft !== draft ? { ...current, draft } : current
  )
}

export function rebaseProjectFileEdit(
  machineId: string,
  file: { cwd: string; path: string; content: string; version: string },
  replaceDraft: boolean
) {
  updateEdit(machineId, file.cwd, file.path, (current) => {
    if (!current) return current
    if (
      current.baseVersion === file.version &&
      current.baseContent === file.content &&
      (!replaceDraft || current.draft === file.content)
    )
      return current
    return {
      ...current,
      baseContent: file.content,
      baseVersion: file.version,
      draft: replaceDraft ? file.content : current.draft,
      revision: replaceDraft ? current.revision + 1 : current.revision,
    }
  })
}

export function endProjectFileEdit(
  machineId: string,
  cwd: string,
  path: string
) {
  updateEdit(machineId, cwd, path, () => undefined)
}

export function endProjectFileEdits(
  machineId: string,
  cwd: string,
  paths: Array<string>
) {
  for (const path of paths) endProjectFileEdit(machineId, cwd, path)
}
