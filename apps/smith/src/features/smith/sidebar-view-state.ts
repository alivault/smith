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

function onStoredChange(
  field: SidebarSyncField,
  storageKey: string,
  load: () => void
) {
  window.addEventListener("smith:sidebar-state", (event) => {
    const { machineId, changed } = (
      event as CustomEvent<{ machineId: string; changed: Array<string> }>
    ).detail
    if (machineId === LOCAL_MACHINE_ID && changed.includes(field)) load()
  })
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

export function collapsedSectionStore() {
  shared ??= createCollapsedSectionStore()
  return shared
}

export type PinOrderStore = SmithStore<Array<string>> & {
  change: (update: (order: Array<string>) => Array<string>) => void
}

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

export function pinOrderStore() {
  sharedPinOrder ??= createPinOrderStore()
  return sharedPinOrder
}

export function forgetPinPlace(machineId: string, key: string) {
  const id = pinId({ machineId, key })
  pinOrderStore().change((order) => order.filter((other) => other !== id))
}
