import { Composer } from "@earendil-works/elanor-react"
import type { FacetSelf } from "@earendil-works/pi-roam/v1"
import { usePageSlot } from "@earendil-works/pi-roam/v1/web"
import {
  composerPart,
  type ComposerButtonProps,
} from "@earendil-works/pi-roam/v1/web/transcript"
import { useEffect } from "react"
import { smith } from "../plugin.ts"
import { branchDraft } from "./index.tsx"

// Insert into the actual session draft, never synthesize a paste or a send.
// Existing typing wins. In that case the Branches pane retains a manual copy.
function Restore({ where }: ComposerButtonProps) {
  const [draft, setDraft] = usePageSlot(branchDraft, where.session ?? "")
  const composer = Composer.useActions()
  useEffect(() => {
    if (!where.session || !draft || draft.conversation !== where.conversation)
      return
    if (composer.getValue().length || !composer.insert(draft.text)) return
    setDraft(undefined)
    if (matchMedia("(pointer: fine)").matches) composer.focus({ at: "end" })
  }, [where.session, where.conversation, draft, setDraft, composer])
  return null
}
export function registerBranchDraft(self: FacetSelf) {
  composerPart(self, {
    slot: "footer",
    part: smith.id("branch-draft-restore"),
    component: Restore,
  })
}
