import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions"
import {
  componentOf,
  homePath,
  useLinkHref,
  useLocate,
  useNarrowViewport,
} from "@earendil-works/pi-roam/v1/web"
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome"
import {
  CodingScreenTitle,
  type CodingScreenTitleProps,
} from "@earendil-works/pi-roam/v1/web/coding"
import { CodingApp } from "@earendil-works/pi-roam/v1/coding"
import type { SessionId } from "@earendil-works/pi-roam/v1"
import { smith } from "../plugin.ts"
import { SquarePenIcon } from "../ui/icons.ts"

/** Roam's title. On a phone, a new agent in the same project is beside it. */
function Title({ shows, BuiltIn }: CodingScreenTitleProps) {
  const narrow = useNarrowViewport()
  return (
    <>
      {narrow && shows.kind === "session" && (
        <NewAgent session={shows.session} />
      )}
      <BuiltIn shows={shows} />
    </>
  )
}
function NewAgent({ session }: { session: SessionId }) {
  const located = useLocate({ kind: "workspace", workspace: session })
  const href = useLinkHref()
  const place =
    located.kind === "ready" &&
    located.placement === "workspace" &&
    located.row.kind === SessionWorkspace.name
      ? located.path.at(-2)
      : undefined
  if (!place) return null
  return (
    <TitleBarItem id={smith.id("new-agent")}>
      <span data-smith-ui="" className="contents">
        <a
          aria-label="New agent"
          data-smith-new-agent=""
          className="flex size-9 items-center justify-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          href={href(homePath(["~new", place.workspace], CodingApp))}
        >
          <SquarePenIcon className="size-4" />
        </a>
      </span>
    </TitleBarItem>
  )
}
export const phoneTitle = componentOf(CodingScreenTitle, Title, {
  replaces: true,
})
