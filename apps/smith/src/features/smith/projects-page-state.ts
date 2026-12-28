import type { AgentStatusFilter } from "@/features/smith/agent-status-filter"
import {
  createSmithStore,
  setStoreState,
  useSelector,
} from "@/features/smith/tanstack-store-utils"
import {
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
} from "@/lib/smith/storage"

/**
 * The view state of the Projects page. It is here and not in the page, so
 * the page looks the same after Back from an agent. The order is stored.
 */

export type ProjectsSort = "activity" | "sidebar"

type ProjectsView = {
  sort: ProjectsSort
  search: string
  /** The open rows (`projectRowId`), with the state of the agents they show. */
  open: Readonly<Record<string, AgentStatusFilter | "all">>
}

const SORT_STORAGE_KEY = "smith-projects-sort"

const store = createSmithStore<ProjectsView>({
  sort:
    safeLocalStorageGetItem(SORT_STORAGE_KEY) === "sidebar"
      ? "sidebar"
      : "activity",
  search: "",
  open: {},
})

export const projectRowId = (machineId: string, project: string) =>
  `${machineId}\0${project}`

export const useProjectsSort = () => useSelector(store, (view) => view.sort)
export const useProjectsSearch = () => useSelector(store, (view) => view.search)

/** What an open row shows; undefined for a closed row. */
export const useOpenProject = (rowId: string) =>
  useSelector(store, (view) => view.open[rowId])

export function setProjectsSort(sort: ProjectsSort) {
  safeLocalStorageSetItem(SORT_STORAGE_KEY, sort)
  setStoreState(store, (view) => ({ ...view, sort }))
}

export function setProjectsSearch(search: string) {
  setStoreState(store, (view) => ({ ...view, search }))
}

export function setOpenProject(
  rowId: string,
  shows: AgentStatusFilter | "all" | undefined
) {
  setStoreState(store, (view) => {
    const open = { ...view.open }
    if (shows) open[rowId] = shows
    else delete open[rowId]
    return { ...view, open }
  })
}

/** A click on a count shows these agents, and a second click closes them. */
export function toggleOpenProject(
  rowId: string,
  shows: AgentStatusFilter | "all"
) {
  setOpenProject(rowId, store.state.open[rowId] === shows ? undefined : shows)
}
