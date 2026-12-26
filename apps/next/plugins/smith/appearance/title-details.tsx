import type { SessionId } from "@earendil-works/pi-roam/v1"
import type { Location } from "@earendil-works/pi-roam/v1/harness"
import {
  componentOf,
  plugin,
  useNarrowViewport,
} from "@earendil-works/pi-roam/v1/web"
import {
  useConversationLocation,
  useMainConversation,
} from "@earendil-works/pi-roam/v1/web/sessions"
import { useWorking } from "../history/bar.tsx"

type Props = {
  readonly session: SessionId
  readonly place: string | undefined
}
// From lib/phone-patch.mjs, below the name in a phone's title.
const Token = plugin("alivault.smith").component<Props>("title-details")

/** The project, its branch and how many files changed there. */
function Details(props: Props) {
  // Elsewhere the conversation says it (conversation-title.tsx).
  return useNarrowViewport() ? <Where {...props} /> : props.place
}
export function Where({ session, place }: Props) {
  const main = useMainConversation(session)
  const where = useConversationLocation(
    session,
    main.kind === "ready" ? main.main : undefined
  )
  const at = where.kind === "ready" ? where.chosen : undefined
  return at ? (
    <Git
      key={`${session}\n${at.machine}\n${at.folder}`}
      session={session}
      location={at}
      place={place}
    />
  ) : (
    place
  )
}
function Git({
  place,
  ...where
}: {
  session: SessionId
  location: Location
  place: string | undefined
}) {
  const { data } = useWorking(where)
  const files = data?.files.length ?? 0
  const count = data?.more ? `${files}+` : files
  return [
    place,
    data?.branch,
    files > 0 && `${count} ${files === 1 ? "change" : "changes"}`,
  ]
    .filter(Boolean)
    .join(" · ")
}
export const titleDetails = componentOf(Token, Details)
