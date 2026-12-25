import type { FacetSelf } from "@earendil-works/pi-roam/v1"
import {
  type CardArgs,
  type Label,
  toolCard,
} from "@earendil-works/pi-roam/v1/web/transcript"
import { smith } from "../plugin.ts"

const words = smith.messages(
  {
    en: {
      using: "Using the browser",
      used: "Used the browser",
      asking:
        "Asks for a tab of your Chrome. Open that tab, then choose this agent in Smith’s popup in the toolbar. On another device, choose Settings → Browser → Share a tab",
      asked: "Asked for a tab of your Chrome",
    },
  },
  "browser-card"
)
export const browserWords = words.translations
const label = (key: Parameters<typeof words.message>[0]): Label => ({
  kind: "tool",
  verb: words.message(key),
})
const sharing = (args: CardArgs) =>
  args.kind === "object" && args.value.action === "use_my_tab"

/** Says what a person has to do while an agent waits for their tab. */
export function registerBrowserCard(self: FacetSelf) {
  toolCard(self, "browser", {
    describe: ({ args }) => label(sharing(args) ? "asked" : "used"),
    running: ({ args }) => label(sharing(args) ? "asking" : "using"),
  })
}
