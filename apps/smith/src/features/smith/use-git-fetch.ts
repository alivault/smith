import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query"
import { useMachineId } from "@/lib/smith/machine-context"
import { toast } from "@/lib/smith/toast"
import { buildRequestUrl, fetchJson } from "./app-shell-utils"
import { smithQueryKeys } from "./query-keys"
import { invalidateGitQueries } from "./right-sidebar-git-data"

/** The toolbar and command palette share the same pending state. */
export function useGitFetch(viewerContextId: string, cwd: string) {
  const machineId = useMachineId()
  const queryClient = useQueryClient()
  const mutationKey = smithQueryKeys.gitAction(viewerContextId, cwd, "fetch")
  const fetching = useIsMutating({ mutationKey }) > 0
  const mutation = useMutation({
    mutationKey,
    mutationFn: (directory: string) =>
      fetchJson<{ ok: true; message: string }>(
        buildRequestUrl("/api/git-fetch", {
          machineId,
          contextId: viewerContextId,
        }),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cwd: directory }),
        }
      ),
    onSuccess: async (result, directory) => {
      await invalidateGitQueries({
        queryClient,
        viewerContextId,
        cwd: directory,
      })
      // Keep the newly available Pull button clear of the notice.
      toast.success(result.message, { position: "bottom-right" })
    },
    onError: (error) => toast.error(error.message || "Failed to fetch changes"),
  })
  return {
    fetching,
    fetchChanges: (directory: string) => {
      if (!directory) {
        toast.error("Open an agent in a repository before running Git actions.")
        return
      }
      if (
        !queryClient.isMutating({
          mutationKey: smithQueryKeys.gitAction(
            viewerContextId,
            directory,
            "fetch"
          ),
        })
      )
        mutation.mutate(directory)
    },
  }
}
