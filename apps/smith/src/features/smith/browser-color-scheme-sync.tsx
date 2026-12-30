import * as React from "react"

import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { useMachines } from "@/features/smith/machine-store"
import { useThemeColorScheme } from "@/features/smith/use-smith-theme"
import { LOCAL_MACHINE_ID, isRemoteMachine } from "@/lib/smith/machine"
import { onServerReconnect } from "@/lib/smith/server-connection"

export const BROWSER_COLOR_SCHEME_FEATURE = "browser-color-scheme"

const DEBOUNCE_MS = 400

const sentSchemes = new Map<string, "light" | "dark">()

async function sendScheme(machineId: string, scheme: "light" | "dark") {
  try {
    await fetchJson(
      buildRequestUrl("/api/browser/color-scheme", {
        machineId,
        contextId: "default",
      }),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scheme }),
      }
    )
    sentSchemes.set(machineId, scheme)
  } catch {}
}

export function BrowserColorSchemeSync() {
  const scheme = useThemeColorScheme()
  const { machines } = useMachines()
  const targets = [
    LOCAL_MACHINE_ID,
    ...machines
      .filter(
        (machine) =>
          isRemoteMachine(machine.id) &&
          machine.state === "online" &&
          machine.features?.includes(BROWSER_COLOR_SCHEME_FEATURE)
      )
      .map((machine) => machine.id),
  ]
  const targetsKey = targets.join(",")
  const [reconnects, setReconnects] = React.useState(0)
  React.useEffect(
    () => onServerReconnect(() => setReconnects((count) => count + 1)),
    []
  )

  React.useEffect(() => {
    if (!scheme) return
    const timer = window.setTimeout(() => {
      for (const machineId of targetsKey.split(",")) {
        if (sentSchemes.get(machineId) !== scheme)
          void sendScheme(machineId, scheme)
      }
    }, DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [scheme, targetsKey, reconnects])

  return null
}
