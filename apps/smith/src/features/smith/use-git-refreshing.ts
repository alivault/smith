import * as React from "react"
import { useQueryClient, type QueryKey } from "@tanstack/react-query"

import { smithQueryKeys } from "@/features/smith/query-keys"

const startsWith = (key: QueryKey, start: QueryKey) =>
  start.every((part, index) => key[index] === part)

/**
 * True while the status, the files, the branches or the history of a folder
 * load. `useIsFetching` hashes the keys of all queries at each change of one:
 * with a query for each of some hundred changed files that takes a second.
 */
export function useGitRefreshing(viewerContextId: string, cwd: string) {
  const queryClient = useQueryClient()
  const { subscribe, isRefreshing } = React.useMemo(() => {
    const cache = queryClient.getQueryCache()
    const keys = [
      smithQueryKeys.gitStatus(viewerContextId, cwd),
      smithQueryKeys.gitFiles(viewerContextId, cwd),
      smithQueryKeys.gitBranches(viewerContextId, cwd),
      smithQueryKeys.gitCommits(viewerContextId, cwd),
    ]
    const isOurs = (key: QueryKey) =>
      keys.some((start) => startsWith(key, start))
    return {
      subscribe: (onChange: () => void) =>
        cache.subscribe((event) => {
          if (event.type !== "updated" && event.type !== "removed") return
          if (isOurs(event.query.queryKey)) onChange()
        }),
      isRefreshing: () =>
        cache
          .getAll()
          .some(
            (query) =>
              query.state.fetchStatus === "fetching" && isOurs(query.queryKey)
          ),
    }
  }, [cwd, queryClient, viewerContextId])
  return React.useSyncExternalStore(subscribe, isRefreshing, () => false)
}
