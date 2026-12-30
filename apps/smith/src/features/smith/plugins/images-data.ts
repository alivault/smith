/** What the views of the Images tab read from the server, and the stars. */
import { useQueryClient } from "@tanstack/react-query"

import { postAgentJson } from "@/features/smith/agent/agent-extensions"
import { errorText } from "@/features/smith/agent/shared"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import {
  withStar,
  type Catalog,
  type CatalogImage,
  type Turns,
} from "@/features/smith/plugins/images-state"
import { useMachineId } from "@/lib/smith/machine-context"
import { toast } from "@/lib/smith/toast"

export type ImagesScope = { agentId: string; viewerContextId: string }

export function useImagesApi({ agentId, viewerContextId }: ImagesScope) {
  const machineId = useMachineId()
  const queryClient = useQueryClient()
  /** The start of the key of all that the tab reads about this agent. */
  const key = ["smith", "images", viewerContextId, agentId]
  const get = <T>(command: string, searchParams: Record<string, string>) =>
    fetchJson<T>(
      buildRequestUrl(`/api/plugins/images/${command}`, {
        machineId,
        contextId: viewerContextId,
        agentId,
        searchParams,
      })
    )

  const setStar = (id: string, starred: boolean) =>
    queryClient.setQueriesData<Catalog | Turns>({ queryKey: key }, (data) =>
      data && "images" in data ? withStar(data, id, starred) : data
    )
  const star = (image: CatalogImage) => {
    const starred = !image.starred
    setStar(image.id, starred)
    // The server tells the clients about the star, also this one.
    postAgentJson(
      machineId,
      viewerContextId,
      agentId,
      "/api/plugins/images/star",
      { id: image.id, starred }
    ).catch((error: unknown) => {
      setStar(image.id, !starred)
      toast.error(errorText(error))
    })
  }

  return {
    key,
    star,
    list: (searchParams: Record<string, string>) =>
      get<Catalog>("list", searchParams),
    turns: () => get<Turns>("turns", {}),
  }
}
