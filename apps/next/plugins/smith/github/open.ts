import { int, obj, opt } from "@earendil-works/pi-roam/v1"
import { plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web"
import { type Query, segmentSchema } from "./contract.ts"

const web = plugin("alivault.smith")
export const GitHubPaneToken = web.sidePart<undefined>("github")
export const selection = web.pageSlot<Query["segment"]>("github-segment", {
  initial: "issues",
  stored: { version: 1, schema: segmentSchema },
})
/** A pull request another pane asked to see. */
export const asked = web.pageSlot<{ number?: number }>("github-asked", {
  initial: {},
  stored: { version: 1, schema: obj({ number: opt(int()) }) },
})
export function useShowPull(session: string) {
  const [, choose] = usePageSlot(selection, session)
  const [, ask] = usePageSlot(asked, session)
  return (number: number) => {
    choose("prs")
    ask({ number })
  }
}
