/**
 * The promise of a subagent's report. A report task is a background task of
 * kind `smith.child-report` or `smith.remote-child-report`. A parent waits on
 * the reports that it has not received yet.
 */
import type { Context } from "@earendil-works/chord/context"
import type {
  CommitChange,
  ConversationId,
  Cursor,
  Harness,
} from "@earendil-works/pi-durable"

type Task = Extract<CommitChange, { type: "task" }>["value"]

/** Only a promised report keeps the caller waiting, not the child itself. */
export function isReport(task: Task) {
  return (
    task.background &&
    (task.kind === "smith.child-report" ||
      task.kind === "smith.remote-child-report")
  )
}

const active = ["pending", "running", "waiting", "sleeping"] as const

/** Track IDs, not task updates: one report can change phase many times. */
export function updateReports(reports: Set<number>, task: Task) {
  if (
    !task.abortRequested &&
    active.some((status) => status === task.state.status)
  )
    reports.add(task.id)
  else reports.delete(task.id)
}

/** Restore all callers on startup, or check one caller from a report task. */
export function activeReports(
  harness: Pick<Harness, "commit">,
  context: Context,
  conversationId?: ConversationId
) {
  return harness.commit(async (tx) => {
    const result = new Map<ConversationId, Set<number>>()
    for (const status of active) {
      let cursor: Cursor | undefined
      do {
        const page = await tx.scanTasks(
          {
            status,
            background: true,
            abortRequested: false,
            ...(conversationId !== undefined ? { conversationId } : {}),
          },
          500,
          cursor
        )
        for (const task of page.items) {
          if (!isReport(task)) continue
          const reports = result.get(task.conversationId) ?? new Set<number>()
          reports.add(task.id)
          result.set(task.conversationId, reports)
        }
        cursor = page.next
      } while (cursor)
    }
    return result
  }, context)
}
