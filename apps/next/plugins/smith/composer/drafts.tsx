import type { FacetSelf } from "@earendil-works/pi-roam/v1"
import {
  composerPart,
  type ComposerButtonProps,
} from "@earendil-works/pi-roam/v1/web/transcript"
import { Target } from "../archive/draft.tsx"
import { Restore } from "../branches/draft.tsx"
import { Remarks } from "../edit/comment.tsx"
import { smith } from "../plugin.ts"

// What other panes put into the message being written. It draws nothing. As one
// part: a phone shows two of these, and puts the others in a menu, where they
// would not run until someone opens it, and find nothing there.
function Drafts(props: ComposerButtonProps) {
  return (
    <>
      <Restore {...props} />
      <Remarks {...props} />
      <Target {...props} />
    </>
  )
}
export const registerDrafts = (self: FacetSelf) =>
  composerPart(self, {
    slot: "footer",
    part: smith.id("drafts"),
    component: Drafts,
  })
