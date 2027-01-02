import * as React from "react"
import {
  BotIcon,
  CheckIcon,
  ClockIcon,
  MessageCircleQuestionIcon,
  PencilLineIcon,
  SquareTerminalIcon,
} from "lucide-react"

import { Spinner } from "@/components/ui/spinner"
import { TitleTooltip } from "@/components/ui/tooltip"
import { agentWaitingLabel } from "@/features/smith/agent-waiting"
import { openOverviewNode } from "@/features/smith/overview/open-overview-node"
import type { ShownPlace } from "@/features/smith/overview/overview-engine"
import type { OverviewNode } from "@/features/smith/overview/overview-forest"
import { formatFolderName } from "@/features/smith/app-shell-common"
import { ProjectIcon } from "@/features/smith/project-icon"
import { formatSidebarAgentTime } from "@/features/smith/sidebar"
import { MachineProvider } from "@/lib/smith/machine-context"
import { overviewComposer } from "@/lib/smith/overview-composer"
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
  if (node.kind === "draft")
    return <PencilLineIcon className={ICON_CLASS} aria-label="Draft" />
  if (node.status === "working") return <Spinner size="sm" aria-label={label} />
  if (node.status === "unread")
    return (
      <span
        role="img"
        aria-label={label}
        className="mx-[3px] size-2 shrink-0 rounded-full bg-primary"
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

function NodeProjectIcon({
  node,
  className,
}: {
  node: OverviewNode
  className: string
}) {
  return (
    <MachineProvider machineId={node.machineId}>
      <ProjectIcon
        project={node.project}
        agent={node.kind === "draft" ? undefined : node.agent}
        className={className}
      />
    </MachineProvider>
  )
}

function CardContent({ node, time }: { node: OverviewNode; time: string }) {
  const place = [formatFolderName(node.project), node.machineLabel]
    .filter(Boolean)
    .join(" · ")
  return (
    <>
      <span className="flex w-full min-w-0 items-center gap-2.5 group-data-far/overview:h-full">
        <NodeProjectIcon
          node={node}
          className="size-8 rounded-[7px] group-data-far/overview:size-10 group-data-far/overview:rounded-[9px]"
        />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 text-[13px] leading-5 font-semibold group-data-far/overview:text-[19px] group-data-far/overview:leading-6">
            <TitleTooltip title={node.title} onlyWhenTruncated>
              <span className="min-w-0 flex-1 truncate group-data-far/overview:line-clamp-2 group-data-far/overview:whitespace-normal">
                {node.title}
              </span>
            </TitleTooltip>
            <span className="flex shrink-0 group-data-far/overview:absolute group-data-far/overview:top-2 group-data-far/overview:right-2">
              <StatusIcon node={node} isRoot />
            </span>
          </span>
          <span className="flex items-center gap-2 text-[11px] leading-4 text-muted-foreground group-data-far/overview:hidden">
            <span className="min-w-0 flex-1 truncate">{place}</span>
            <span className="shrink-0 tabular-nums">{time}</span>
          </span>
        </span>
      </span>
      {node.text ? (
        <span className="mt-1.5 line-clamp-2 text-xs leading-[17px] text-muted-foreground group-data-far/overview:hidden">
          {node.text}
        </span>
      ) : null}
    </>
  )
}

function RowContent({ node, time }: { node: OverviewNode; time: string }) {
  return (
    <span className="flex w-full min-w-0 items-center gap-2 text-xs font-medium group-data-far/overview:text-[17px]">
      <StatusIcon node={node} isRoot={false} />
      {node.isInOtherProject ? (
        <TitleTooltip title={formatFolderName(node.project)}>
          <span className="shrink-0">
            <NodeProjectIcon node={node} className="size-4" />
          </span>
        </TitleTooltip>
      ) : null}
      <TitleTooltip title={node.title} onlyWhenTruncated>
        <span className="min-w-0 flex-1 truncate">{node.title}</span>
      </TitleTooltip>
      {time ? (
        <span className="shrink-0 text-[11px] font-normal text-muted-foreground tabular-nums group-data-far/overview:hidden">
          {time}
        </span>
      ) : null}
    </span>
  )
}

export const OverviewNodeView = React.memo(function OverviewNodeView({
  place,
  now,
  hasMenu,
  attach,
  onFocus,
  onHover,
}: {
  place: ShownPlace
  now: number
  hasMenu: boolean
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
        node.kind === "draft" && "border-dashed border-muted-foreground/50",
        node.status === "working" && "border-(--primary-text)/70",
        node.status === "asks" && "border-warning",
        node.kind === "job" && node.status === "job" && "text-success",
        isQuiet && !isRoot && "text-muted-foreground",
        hasMenu && "bg-hover"
      )}
      onClick={(event) => {
        if (node.kind === "draft") {
          const { left, top } = event.currentTarget.getBoundingClientRect()
          overviewComposer.aim({ x: left, y: top })
        }
        openOverviewNode(node)
      }}
      onFocus={(event) => {
        if (event.currentTarget.matches(":focus-visible")) onFocus(node.key)
      }}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") onHover(node.key)
      }}
      onPointerLeave={() => onHover(undefined)}
    >
      {isRoot ? (
        <CardContent node={node} time={time} />
      ) : (
        <RowContent node={node} time={time} />
      )}
    </button>
  )
})
