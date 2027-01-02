import * as React from "react"

import { overviewForest } from "@/features/smith/overview/overview-forest"
import { useMachines } from "@/features/smith/machine-store"
import { queueMachineAction } from "@/lib/smith/machine"

const DECISION_MS = 1200

function isReload() {
  const [navigation] = performance.getEntriesByType("navigation")
  return (
    navigation instanceof PerformanceNavigationTiming &&
    navigation.type === "reload"
  )
}

export function useOverviewAtStart({
  machineId,
  hasPlace,
}: {
  machineId: string
  hasPlace: boolean
}) {
  const { machines, loaded } = useMachines()
  const [isDeciding, setIsDeciding] = React.useState(
    () => !hasPlace && !isReload()
  )
  const hasAgents = loaded && overviewForest(machines).length > 0

  React.useEffect(() => {
    if (!isDeciding) return
    if (loaded) {
      if (hasAgents)
        queueMachineAction(machineId, { type: "open-overview", replace: true })
      setIsDeciding(false)
      return
    }
    const timer = setTimeout(() => setIsDeciding(false), DECISION_MS)
    return () => clearTimeout(timer)
  }, [hasAgents, isDeciding, loaded, machineId])

  return isDeciding
}
