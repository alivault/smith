import { clientRunsOn } from "@/features/smith/agent/preview-client"
import { usePreviewClient } from "@/features/smith/agent/use-preview-client"
import { fetchJson } from "@/features/smith/app-shell-utils"
import { useMachineFeature } from "@/features/smith/machine-store"
import { machineApiUrl } from "@/lib/smith/machine"
import { useMachineId } from "@/lib/smith/machine-context"
import { toast } from "@/lib/smith/toast"

export function useRevealInFinder(cwd: string) {
  const machineId = useMachineId()
  const hasFinder = useMachineFeature("reveal-in-finder")
  const client = usePreviewClient()
  if (!hasFinder || !clientRunsOn(client, machineId)) return undefined
  return (path: string) => {
    void fetchJson(machineApiUrl(machineId, "/api/files/reveal"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cwd, path }),
    }).catch((error: unknown) =>
      toast.error("Could not show the file in Finder", {
        description: error instanceof Error ? error.message : undefined,
      })
    )
  }
}
