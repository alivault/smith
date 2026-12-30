import { MessageCircleQuestionIcon } from "lucide-react"

import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"

const STATUSES = [
  {
    status: "waiting",
    icon: <MessageCircleQuestionIcon className="size-3.5!" />,
    title: "waiting for you",
    className: "text-amber-600 dark:text-amber-500",
  },
  {
    status: "working",
    icon: <Spinner size="xs" />,
    title: "working",
    className: undefined,
  },
  {
    status: "done",
    icon: <span className="size-2 rounded-full bg-primary" />,
    title: "done",
    className: undefined,
  },
] as const

/** The agents that wait, work, or are done and unread. */
export function AgentStatusCounts({
  counts,
}: {
  counts: Record<(typeof STATUSES)[number]["status"], number>
}) {
  return STATUSES.map(({ status, icon, title, className }) => {
    const count = counts[status]
    return count > 0 ? (
      <span
        key={status}
        role="img"
        aria-label={`${count} ${title}`}
        data-agent-status={status}
        className={cn(
          "flex shrink-0 items-center gap-1 text-xs tabular-nums",
          className
        )}
      >
        {icon}
        {count}
      </span>
    ) : null
  })
}
