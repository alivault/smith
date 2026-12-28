import * as React from "react"

import { getErrorMessage } from "@/features/smith/right-sidebar-shared"
import { toast } from "@/lib/smith/toast"

/**
 * A notice while a git view shows and its data does not load. The views of
 * one folder fail together, so they share one notice.
 */
export function useGitErrorToast(
  active: boolean,
  error: Error | null,
  errorUpdatedAt: number | undefined
) {
  React.useEffect(() => {
    if (!active || !error) return
    toast.error(getErrorMessage(error, "Failed to load git view"), {
      id: "git-view-error",
    })
  }, [active, error, errorUpdatedAt])
}
