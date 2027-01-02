import type { Context } from "@earendil-works/chord/context"
import type {
  CommitChange,
  ConversationId,
  Cursor,
  Harness,
} from "@earendil-works/pi-durable"

type Task = Extract<CommitChange, { type: "task" }>["value"]

export function isReport(task: Task) {
  return (
    task.background &&
    (task.kind === "smith.child-report" ||
      task.kind === "smith.remote-child-report")
  )
}

const active = ["pending", "running", "waiting", "sleeping"] as const

export function updateReports(reports: Set<number>, task: Task) {
  if (
    !task.abortRequested &&
    active.some((status) => status === task.state.status)
  )
    reports.add(task.id)
  else reports.delete(task.id)
}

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
