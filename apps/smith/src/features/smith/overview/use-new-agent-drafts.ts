import * as React from "react"

import type { MachineInfo } from "@/features/smith/machine-store"
import type { NewAgentDraft } from "@/features/smith/overview/overview-forest"
import { LOCAL_MACHINE_ID } from "@/lib/smith/machine"
import { overviewComposer } from "@/lib/smith/overview-composer"
import { storedNewAgentDrafts } from "@/lib/smith/storage"

export function useNewAgentDrafts(machines: ReadonlyArray<MachineInfo>) {
  const snapshot = React.useSyncExternalStore(overviewComposer.subscribe, () =>
    JSON.stringify(
      machines
        .filter(({ enabled, state }) => enabled && state === "online")
        .flatMap(({ id, label }) =>
          storedNewAgentDrafts(id).map((draft) => ({
            ...draft,
            machineId: id,
            machineLabel: id === LOCAL_MACHINE_ID ? "" : label,
          }))
        )
    )
  )
  return React.useMemo(
    () => JSON.parse(snapshot) as Array<NewAgentDraft>,
    [snapshot]
  )
}
