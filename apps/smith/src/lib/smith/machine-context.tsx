import * as React from "react"

const MachineIdContext = React.createContext<string | null>(null)

export function MachineProvider({
  machineId,
  children,
}: {
  machineId: string
  children: React.ReactNode
}) {
  return <MachineIdContext value={machineId}>{children}</MachineIdContext>
}

export function useMachineId() {
  const machineId = React.useContext(MachineIdContext)
  if (machineId === null) {
    throw new Error("useMachineId needs a MachineProvider")
  }
  return machineId
}

export function useOptionalMachineId() {
  return React.useContext(MachineIdContext)
}

export function isInShownMachineShell(element: Element) {
  const shell = element.closest<HTMLElement>("[data-machine-shell]")
  return !shell || shell.style.display !== "none"
}
