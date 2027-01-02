import * as React from "react"
import {
  BotIcon,
  CheckIcon,
  ClockIcon,
  MessageCircleQuestionIcon,
  SquareTerminalIcon,
} from "lucide-react"

import { Spinner } from "@/components/ui/spinner"
import { TitleTooltip } from "@/components/ui/tooltip"
import { agentWaitingLabel } from "@/features/smith/agent-waiting"
import type { ShownPlace } from "@/features/smith/overview/overview-engine"
import type { OverviewNode } from "@/features/smith/overview/overview-forest"
import { formatSidebarAgentTime } from "@/features/smith/sidebar"
import { openMachine } from "@/lib/smith/machine"
import { cn } from "@/lib/utils"

const ICON_CLASS = "size-3.5 shrink-0"

const STATUS_LABELS = {
  asks: "Waits for your answer",
  working: "Working",
  unread: "Unread",
  job: "Runs a job",
  done: "Finished",
}

function StatusIcon({ node, isRoot }: { node: OverviewNode; isRoot: boolean }) {
  if (node.status === "waiting")
    return (
      <ClockIcon
        className={cn(ICON_CLASS, "text-muted-foreground")}
        aria-label={agentWaitingLabel(node.waiting ?? "")}
      />
    )
  const label = STATUS_LABELS[node.status]
  if (node.status === "asks")
    return (
      <MessageCircleQuestionIcon
        className={cn(ICON_CLASS, "text-warning")}
        aria-label={label}
      />
    )
  if (node.status === "working") return <Spinner size="sm" aria-label={label} />
  if (node.status === "unread")
    return (
      <span
        role="img"
        aria-label={label}
        className="mx-[3px] size-2 shrink-0 rounded-full bg-success"
      />
    )
  if (node.status === "job")
    return (
      <SquareTerminalIcon
        className={cn(ICON_CLASS, "text-success")}
        aria-label={label}
      />
    )
  const DoneIcon = isRoot ? CheckIcon : BotIcon
  return <DoneIcon className={ICON_CLASS} aria-label={label} />
}

function openNode(node: OverviewNode) {
  const jobId = node.kind === "job" ? node.key.split("/job/")[1] : undefined
  openMachine(node.machineId, {
    agentId: node.agentId,
    ...(jobId ? { action: { type: "open-job-terminal", jobId } } : {}),
  })
}

export const OverviewNodeView = React.memo(function OverviewNodeView({
  place,
  now,
  attach,
  onFocus,
  onHover,
}: {
  place: ShownPlace
  now: number
  attach: (key: string, element: HTMLElement) => () => void
  onFocus: (key: string) => void
  onHover: (key: string | undefined) => void
}) {
  const { node, isRoot, isLeaving, width, height } = place
  const isQuiet = node.status === "done"
  const time = node.time ? formatSidebarAgentTime(node.time, now) : ""
  return (
    <button
      ref={(element) => (element ? attach(node.key, element) : undefined)}
      type="button"
      data-overview-node={node.key}
      data-overview-status={node.status}
      disabled={isLeaving}
      style={{ width, height }}
      className={cn(
        "absolute top-0 left-0 z-10 flex origin-center border bg-card text-left text-card-foreground opacity-0 transition-[border-color,background-color] duration-300 outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring",
        isRoot
          ? "flex-col rounded-xl px-3 py-2.5 shadow-sm"
          : "items-center rounded-lg px-2.5",
        node.status === "working" && "border-(--primary-text)/70",
        node.status === "asks" && "border-warning",
        node.kind === "job" && node.status === "job" && "text-success",
        isQuiet && !isRoot && "text-muted-foreground"
      )}
      onClick={() => openNode(node)}
      onFocus={(event) => {
        if (event.currentTarget.matches(":focus-visible")) onFocus(node.key)
      }}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") onHover(node.key)
      }}
      onPointerLeave={() => onHover(undefined)}
    >
      <span
        className={cn(
          "flex w-full min-w-0 items-center gap-2",
          isRoot
            ? "text-[13px] leading-5 font-semibold group-data-far/overview:h-full group-data-far/overview:text-[22px] group-data-far/overview:leading-7"
            : "text-xs font-medium group-data-far/overview:text-[17px]"
        )}
      >
        <StatusIcon node={node} isRoot={isRoot} />
        <TitleTooltip title={node.title} onlyWhenTruncated>
          <span
            className={cn(
              "min-w-0 flex-1 truncate",
              isRoot &&
                "group-data-far/overview:line-clamp-2 group-data-far/overview:whitespace-normal"
            )}
          >
            {node.title}
          </span>
        </TitleTooltip>
        {time ? (
          <span className="shrink-0 text-[11px] font-normal text-muted-foreground tabular-nums group-data-far/overview:hidden">
            {time}
          </span>
        ) : null}
      </span>
      {isRoot && node.text ? (
        <span className="mt-0.5 line-clamp-2 text-xs leading-[17px] text-muted-foreground group-data-far/overview:hidden">
          {node.text}
        </span>
      ) : null}
    </button>
  )
})
