import { useMachines } from "@/features/smith/machine-store"
import { hubVersion } from "@/features/smith/machine-update"
import { machineNeedsAttention } from "@/features/smith/machines-page-model"
import {
  createSmithStore,
  setStoreState,
  useSelector,
} from "@/features/smith/tanstack-store-utils"

/** The machines that need the user, in words, for the page's button. */
export function useMachinesAttention() {
  const { machines } = useMachines()
  const hub = hubVersion(machines)
  const names = machines
    .filter((machine) => machineNeedsAttention(machine, hub))
    .map((machine) => machine.label)
  if (names.length === 0) return undefined
  return `${names.join(", ")} ${names.length === 1 ? "needs" : "need"} attention`
}

/**
 * The view state of the Machines page. It is here and not in the page, so
 * the page looks the same after Back, and the button that opens the page for
 * a machine can be in the sidebar, in the shell of a machine, or in a dialog.
 */
type MachinesView = {
  /** The open rows. */
  open: Readonly<Record<string, true>>
  /** The page goes to this machine and marks it for a moment. */
  target?: { machineId: string }
}

const store = createSmithStore<MachinesView>({ open: {} })

export const useMachineOpen = (machineId: string) =>
  useSelector(store, (view) => machineId in view.open)

export function setMachineOpen(machineId: string, isOpen: boolean) {
  setStoreState(store, (view) => {
    const open = { ...view.open }
    if (isOpen) open[machineId] = true
    else delete open[machineId]
    return { ...view, open }
  })
}

/** Each request is a new object. */
export const usePageTarget = (machineId: string) =>
  useSelector(store, ({ target }) =>
    target?.machineId === machineId ? target : undefined
  )

/** `undefined` opens the page for no machine in particular. */
export function setPageTarget(machineId: string | undefined) {
  if (machineId) setMachineOpen(machineId, true)
  setStoreState(store, (view) => ({
    ...view,
    target: machineId ? { machineId } : undefined,
  }))
}
