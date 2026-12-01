/**
 * The agent's browser follows the Smith theme: this window sends the light
 * or dark scheme of its theme to each machine, because each machine runs its
 * own browser (server/src/services/browser.ts). Remote machines get it
 * through the hub's proxy. It sends on load and after a change of the theme
 * or of the system appearance, debounced, and only to a machine that does
 * not have the scheme from this window yet. With more windows or clients,
 * the last one to send wins.
 */
import * as React from "react"

import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { useMachines } from "@/features/smith/machine-store"
import { useThemeColorScheme } from "@/features/smith/use-smith-theme"
import { LOCAL_MACHINE_ID, isRemoteMachine } from "@/lib/smith/machine"
import { onServerReconnect } from "@/lib/smith/server-connection"

export const BROWSER_COLOR_SCHEME_FEATURE = "browser-color-scheme"

const DEBOUNCE_MS = 400

/** The scheme that each machine has from this window. */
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
  } catch {
    // The machine is offline or restarts: it gets the scheme when it is
    // online again, or when the hub reconnects.
  }
}

export function BrowserColorSchemeSync() {
  const scheme = useThemeColorScheme()
  const { machines } = useMachines()
  // The hub, and the remote machines that are online and know the route.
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
  // A new try after the hub was unreachable.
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
