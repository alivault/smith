/**
 * The names of the git tabs before they were a plugin, in storage: "review"
 * and "history" were tools, and a commit diff was a tab of its own kind with
 * its data in `diffs`. The readers of storage pass each stored value through
 * here, so no tab, order or shown tab gets lost.
 */
import {
  GIT_CHANGES_TAB,
  GIT_COMMIT_DIFF_KIND,
  GIT_HISTORY_TAB,
} from "@/features/smith/plugins/git-tabs"
import { documentTabRowItem, sidebarDocumentId } from "@/features/smith/tab-row"

const OLD_COMMIT_DIFF = "commit-diff:"

/** The present name of a stored tab. */
export function currentTabItem(item: unknown): unknown {
  if (item === "review") return GIT_CHANGES_TAB
  if (item === "history") return GIT_HISTORY_TAB
  if (typeof item === "string" && item.startsWith(OLD_COMMIT_DIFF))
    return documentTabRowItem(
      sidebarDocumentId({
        kind: GIT_COMMIT_DIFF_KIND,
        key: item.slice(OLD_COMMIT_DIFF.length),
      })
    )
  return item
}

/** The documents of a stored layout; an older version kept commit diffs. */
export function currentDocuments(
  stored: Record<string, unknown>
): Array<unknown> {
  if (Array.isArray(stored.documents)) return stored.documents
  if (!Array.isArray(stored.diffs)) return []
  return stored.diffs.flatMap((data: unknown) =>
    data && typeof data === "object" && "key" in data && "title" in data
      ? [
          {
            kind: GIT_COMMIT_DIFF_KIND,
            key: data.key,
            title: data.title,
            data,
          },
        ]
      : []
  )
}
