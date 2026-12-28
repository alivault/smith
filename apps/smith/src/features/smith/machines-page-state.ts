/**
 * The machine that the Machines page was opened for: the page scrolls to it
 * and marks it for a moment. Window state, because the button that opens the
 * page can be in the sidebar, in the shell of a machine, or in a dialog.
 */
import * as React from "react"

import { useMachines } from "@/features/smith/machine-store"
import { hubVersion } from "@/features/smith/machine-update"
import { machineNeedsAttention } from "@/features/smith/machines-page-model"

/** For the title of the page. */
export function useMachineCount() {
  return useMachines().machines.length
}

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

type Request = { machineId: string }

let request: Request | undefined
const listeners = new Set<() => void>()

/** `undefined` opens the page for no machine in particular. */
export function requestPageMachine(machineId: string | undefined) {
  request = machineId ? { machineId } : undefined
  for (const listener of listeners) listener()
}

/** The marked row takes the request, so the page does not mark it again. */
export function takePageMachine(taken: Request) {
  if (request === taken) requestPageMachine(undefined)
}

/** The request for this machine; each request is a new object. */
export function usePageMachineRequest(machineId: string) {
  return React.useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    () => (request?.machineId === machineId ? request : undefined),
    () => undefined
  )
}
