import * as React from "react"

import { TraceDescription } from "@/components/ui/trace"
import { TitleTooltip } from "@/components/ui/tooltip"
import {
  formatClockTime,
  formatDuration,
  useSecondClock,
} from "@/lib/smith/duration"

/**
 * How long something took, as the muted time at the end of a trace line. It
 * counts up with the shared clock while `endedAt` is absent. The tooltip is
 * `title`, or the start and end clock times.
 */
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

/** "Started 10:42:03 · Ended 10:43:07", without the end while it runs. */
function spanTitle(startedAt: number, endedAt: number | undefined) {
  return endedAt === undefined
    ? `Started ${formatClockTime(startedAt)}`
    : `Started ${formatClockTime(startedAt)} · Ended ${formatClockTime(endedAt)}`
}

export { Elapsed, RunningElapsed, spanTitle }
