/**
 * Which sections of the sidebar (Pinned, Recent) are closed, and the order of
 * the pins. The sections have the agents of all machines, so the hub's machine keeps the state. It is
 * in local storage under the key that the sidebar sync sends to the server
 * (`sidebar-sync.ts`), so it is the same in all browsers. The iPhone app keeps
 * its collapsed projects in the same record, so entries that the web does not
 * know stay.
 */
import { pinId } from "@/features/smith/agent-rows"
import type { SidebarSyncField } from "@/features/smith/sidebar-sync"
import {
  createSmithStore,
  setStoreState,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import {
  COLLAPSED_PROJECTS_STORAGE_KEY,
  PIN_ORDER_STORAGE_KEY,
  machineLocalStorageSetItem,
  readStoredCollapsedProjects,
  readStoredPinOrder,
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

/** Call `load` when something else changed this state of the hub's machine. */
function onStoredChange(
  field: SidebarSyncField,
  storageKey: string,
  load: () => void
) {
  // Another device changed the shared state (see `sidebar-sync.ts`).
  window.addEventListener("smith:sidebar-state", (event) => {
    const { machineId, changed } = (
      event as CustomEvent<{ machineId: string; changed: Array<string> }>
    ).detail
    if (machineId === LOCAL_MACHINE_ID && changed.includes(field)) load()
  })
  // Another tab of this browser changed it.
  window.addEventListener("storage", (event) => {
    const scoped = event.key ? storageKeyMachine(event.key) : undefined
    if (scoped?.key === storageKey && scoped.machineId === LOCAL_MACHINE_ID)
      load()
  })
}

export function createCollapsedSectionStore(): CollapsedSectionStore {
  const stored = () => readStoredCollapsedProjects(LOCAL_MACHINE_ID)
  const store = createSmithStore<CollapsedSections>(
    stored(),
    sameCollapsedSections
  )
  onStoredChange("collapsedProjects", COLLAPSED_PROJECTS_STORAGE_KEY, () =>
    setStoreState(store, stored())
  )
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

export type PinOrderStore = SmithStore<Array<string>> & {
  change: (update: (order: Array<string>) => Array<string>) => void
}

/** The order of the pins of all machines (`orderPins` in `agent-rows.ts`). */
export function createPinOrderStore(): PinOrderStore {
  const stored = () => readStoredPinOrder(LOCAL_MACHINE_ID)
  const store = createSmithStore<Array<string>>(
    stored(),
    (left, right) => JSON.stringify(left) === JSON.stringify(right)
  )
  onStoredChange("pinOrder", PIN_ORDER_STORAGE_KEY, () =>
    setStoreState(store, stored())
  )
  return Object.assign(store, {
    change(update: (order: Array<string>) => Array<string>) {
      const next = update(store.state)
      if (JSON.stringify(next) === JSON.stringify(store.state)) return
      setStoreState(store, next)
      machineLocalStorageSetItem(
        LOCAL_MACHINE_ID,
        PIN_ORDER_STORAGE_KEY,
        JSON.stringify(next)
      )
    },
  })
}

let sharedPinOrder: PinOrderStore | undefined

/** The one store of the page. */
export function pinOrderStore() {
  sharedPinOrder ??= createPinOrderStore()
  return sharedPinOrder
}

/** A pin that the user adds or removes has no place: a new one goes on top. */
export function forgetPinPlace(machineId: string, key: string) {
  const id = pinId({ machineId, key })
  pinOrderStore().change((order) => order.filter((other) => other !== id))
}
