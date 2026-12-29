/**
 * Which sections of the sidebar (Pinned, Recent) are closed. The sections
 * have the agents of all machines, so the hub's machine keeps the state. It is
 * in local storage under the key that the sidebar sync sends to the server
 * (`sidebar-sync.ts`), so it is the same in all browsers. The iPhone app keeps
 * its collapsed projects in the same record, so entries that the web does not
 * know stay.
 */
import {
  createSmithStore,
  setStoreState,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import {
  COLLAPSED_PROJECTS_STORAGE_KEY,
  machineLocalStorageSetItem,
  readStoredCollapsedProjects,
} from "@/lib/smith"
import { LOCAL_MACHINE_ID, storageKeyMachine } from "@/lib/smith/machine"

/** A closed section has an entry; an open one has none. */
type CollapsedSections = Record<string, boolean>

export type CollapsedSectionStore = SmithStore<CollapsedSections> & {
  setCollapsed: (section: string, collapsed: boolean) => void
}

function sameCollapsedSections(
  left: CollapsedSections,
  right: CollapsedSections
) {
  const leftKeys = Object.keys(left).filter((key) => left[key])
  const rightKeys = Object.keys(right).filter((key) => right[key])
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every((key) => Boolean(right[key]))
  )
}

export function createCollapsedSectionStore(): CollapsedSectionStore {
  const stored = () => readStoredCollapsedProjects(LOCAL_MACHINE_ID)
  const store = createSmithStore<CollapsedSections>(
    stored(),
    sameCollapsedSections
  )
  const load = () => setStoreState(store, stored())
  // Another device changed the shared state (see `sidebar-sync.ts`).
  window.addEventListener("smith:sidebar-state", (event) => {
    const { machineId, changed } = (
      event as CustomEvent<{ machineId: string; changed: Array<string> }>
    ).detail
    if (machineId === LOCAL_MACHINE_ID && changed.includes("collapsedProjects"))
      load()
  })
  // Another tab of this browser changed it.
  window.addEventListener("storage", (event) => {
    const scoped = event.key ? storageKeyMachine(event.key) : undefined
    if (
      scoped?.key === COLLAPSED_PROJECTS_STORAGE_KEY &&
      scoped.machineId === LOCAL_MACHINE_ID
    )
      load()
  })
  return Object.assign(store, {
    setCollapsed(section: string, collapsed: boolean) {
      if (Boolean(store.state[section]) === collapsed) return
      const next = { ...store.state }
      if (collapsed) next[section] = true
      else delete next[section]
      setStoreState(store, next)
      machineLocalStorageSetItem(
        LOCAL_MACHINE_ID,
        COLLAPSED_PROJECTS_STORAGE_KEY,
        JSON.stringify(next)
      )
    },
  })
}

let shared: CollapsedSectionStore | undefined

/** The one store of the page. */
export function collapsedSectionStore() {
  shared ??= createCollapsedSectionStore()
  return shared
}
