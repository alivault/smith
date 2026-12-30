import * as React from "react"

import { TraceDescription } from "@/components/ui/trace"
import { TitleTooltip } from "@/components/ui/tooltip"
import {
  formatClockTime,
  formatDuration,
  useSecondClock,
} from "@/lib/smith/duration"

function Elapsed({
  endedAt,
  startedAt,
  title,
  ...props
}: Omit<React.ComponentProps<typeof TraceDescription>, "title"> & {
  endedAt?: number
  startedAt: number
  title?: string
}) {
  return (
    <TitleTooltip title={title ?? spanTitle(startedAt, endedAt)}>
      <TraceDescription {...props}>
        {endedAt === undefined ? (
          <RunningElapsed startedAt={startedAt} />
        ) : (
          formatDuration(endedAt - startedAt)
        )}
      </TraceDescription>
    </TitleTooltip>
  )
}

function RunningElapsed({ startedAt }: { startedAt: number }) {
  const now = useSecondClock()
  return formatDuration(now - startedAt)
}

function spanTitle(startedAt: number, endedAt: number | undefined) {
  return endedAt === undefined
    ? `Started ${formatClockTime(startedAt)}`
    : `Started ${formatClockTime(startedAt)} · Ended ${formatClockTime(endedAt)}`
}

export { Elapsed, RunningElapsed, spanTitle }
