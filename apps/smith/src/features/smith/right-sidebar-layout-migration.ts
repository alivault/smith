import {
  GIT_CHANGES_TAB,
  GIT_COMMIT_DIFF_KIND,
  GIT_HISTORY_TAB,
} from "@/features/smith/plugins/git-tabs"
import { documentTabRowItem, sidebarDocumentId } from "@/features/smith/tab-row"

const OLD_COMMIT_DIFF = "commit-diff:"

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
