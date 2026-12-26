import { Pi, sessionOf } from "@earendil-works/pi-roam/v1"
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions"
import {
  useLocate,
  useNames,
  usePageView,
} from "@earendil-works/pi-roam/v1/web"
import type { WorkspaceId } from "@earendil-works/pi-roam/v1"
import { Where } from "./title-details.tsx"

/** The agent's name at the top of its conversation, with where it works. A
 * phone has them in its title. As tall as the Git bar beside it. */
export function ConversationTitle() {
  const page = usePageView()
  const shown = page.kind === "app" ? page.target?.workspace : undefined
  return (
    <div data-smith-ui="" className="contents">
      <div
        data-smith-conversation-title=""
        className="flex h-[41px] shrink-0 items-center gap-2 border-0 border-b border-solid border-border bg-background px-4 text-[13px]"
      >
        {shown && <Name key={shown} workspace={shown} />}
      </div>
    </div>
  )
}

function Name({ workspace }: { workspace: WorkspaceId }) {
  // The same authorized, live name and path as in Roam's own title.
  const located = useLocate({ kind: "workspace", workspace })
  const names = useNames()
  if (
    located.kind !== "ready" ||
    located.placement !== "workspace" ||
    located.row.kind !== SessionWorkspace.name
  )
    return null
  const place = located.path.at(-2)
  const name = names.place(located.row.kind, located.row.name)
  return (
    <>
      <h1
        dir="auto"
        title={name}
        className="m-0 min-w-0 truncate text-[13px] font-semibold text-foreground"
      >
        {name}
      </h1>
      <span className="max-w-1/2 shrink-0 truncate text-xs text-muted-foreground">
        <Where
          session={sessionOf(workspace)}
          place={
            place && place.kind !== Pi.name
              ? names.place(place.kind, place.name)
              : undefined
          }
        />
      </span>
    </>
  )
}
