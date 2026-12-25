import { componentOf } from "@earendil-works/pi-roam/v1/web"
import {
  SessionMark,
  type SessionMarkProps,
} from "@earendil-works/pi-roam/v1/web/sessions"
import {
  WorkingMark,
  type WorkingMarkProps,
} from "@earendil-works/pi-roam/v1/web/transcript"
import { BotIcon, CircleAlertIcon, LoaderCircleIcon } from "../ui/icons.ts"

import { cn } from "../ui/utils.ts"

/** Reserve the same 16px column for every state, even idle. */
export function StatusGlyph({ status }: { status: string }) {
  switch (status) {
    case "working":
      return (
        <LoaderCircleIcon
          aria-hidden="true"
          className="size-3.5 motion-safe:animate-spin"
        />
      )
    case "failed":
      return (
        <CircleAlertIcon
          aria-hidden="true"
          className="size-3.5 text-destructive"
        />
      )
    case "unread":
      return <i className="size-2 rounded-full bg-primary" />
    case "stopped":
      return <i className="size-1.5 rounded-full bg-muted-foreground" />
    default:
      return null
  }
}

const words = {
  idle: undefined,
  unread: "New answer",
  working: "Working",
  failed: "Failed",
}
/** The host's own mark, in titles, chips and lists outside the sidebar. */
function Mark({ status, reason }: SessionMarkProps) {
  const label =
    status === "failed" && reason ? `Failed: ${reason}` : words[status]
  return (
    <span
      data-smith-ui=""
      data-session-mark={status}
      className="inline-flex size-4 shrink-0 items-center justify-center text-muted-foreground"
      title={label}
      {...(label
        ? { role: "img", "aria-label": label }
        : { "aria-hidden": true })}
    >
      <StatusGlyph status={status} />
    </span>
  )
}
/** An agent at work, or at rest, in chips and lists. */
function Working({ working, className }: WorkingMarkProps) {
  return (
    <span
      data-smith-ui=""
      aria-hidden="true"
      data-working={working ? "" : undefined}
      className={cn(
        "inline-flex size-4 shrink-0 items-center justify-center text-muted-foreground",
        className
      )}
    >
      {working ? (
        <StatusGlyph status="working" />
      ) : (
        <BotIcon className="size-3.5" />
      )}
    </span>
  )
}
export const statusMarks = [
  componentOf(SessionMark, Mark, { replaces: true }),
  componentOf(WorkingMark, Working, { replaces: true }),
]
