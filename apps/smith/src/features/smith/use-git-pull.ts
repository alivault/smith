import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query"

import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { smithQueryKeys } from "@/features/smith/query-keys"
import { invalidateGitQueries } from "@/features/smith/right-sidebar-git-data"
import type { GitActionResponse } from "@/lib/smith/api"
import { useMachineId } from "@/lib/smith/machine-context"
import { toast } from "@/lib/smith/toast"

/** All pull buttons and the shortcut share the same pending state. */
export function useGitPull(viewerContextId: string, cwd: string) {
  const machineId = useMachineId()
  const queryClient = useQueryClient()
  const mutationKey = smithQueryKeys.gitAction(viewerContextId, cwd, "pull")
  const pulling = useIsMutating({ mutationKey }) > 0
  const mutation = useMutation({
    mutationKey,
    mutationFn: (directory: string) =>
      fetchJson<GitActionResponse>(
        buildRequestUrl("/api/git-pull", {
          machineId,
          contextId: viewerContextId,
        }),
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cwd: directory }),
        }
      ),
    onSuccess: (_response, directory) =>
      invalidateGitQueries({ queryClient, viewerContextId, cwd: directory }),
    // Clear of the Pull button, for the next try.
    onError: (error) =>
      toast.error(error.message || "Failed to pull changes", {
        position: "bottom-right",
      }),
  })
  return {
    pulling,
    /** Whether it pulled. A second pull does not start. */
    pullChanges: async (directory: string) => {
      if (
        queryClient.isMutating({
          mutationKey: smithQueryKeys.gitAction(
            viewerContextId,
            directory,
            "pull"
          ),
        })
      )
        return false
      return mutation.mutateAsync(directory).then(
        () => true,
        () => false
      )
    },
  }
}
