import {
  createSmithStore,
  setStoreState,
  useSelector,
} from "@/features/smith/tanstack-store-utils"

/**
 * The view state of the Projects page. It is here and not in the page, so
 * the page looks the same after Back from an agent.
 */
type ProjectsView = {
  search: string
  /** The open rows (`projectRowId`). */
  open: Readonly<Record<string, true>>
}

const store = createSmithStore<ProjectsView>({ search: "", open: {} })

export const projectRowId = (machineId: string, project: string) =>
  `${machineId}\0${project}`

export const useProjectsSearch = () => useSelector(store, (view) => view.search)

export const useProjectOpen = (rowId: string) =>
  useSelector(store, (view) => rowId in view.open)

export function setProjectsSearch(search: string) {
  setStoreState(store, (view) => ({ ...view, search }))
}

export function setProjectOpen(rowId: string, isOpen: boolean) {
  setStoreState(store, (view) => {
    const open = { ...view.open }
    if (isOpen) open[rowId] = true
    else delete open[rowId]
    return { ...view, open }
  })
}
