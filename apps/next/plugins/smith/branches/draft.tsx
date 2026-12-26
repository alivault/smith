import { Composer } from "@earendil-works/elanor-react"
import { usePageSlot } from "@earendil-works/pi-roam/v1/web"
import { type ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript"
import { useEffect } from "react"
import { branchDraft } from "./index.tsx"

// Insert into the actual session draft, never synthesize a paste or a send.
// Existing typing wins. In that case the Branches pane retains a manual copy.
export function Restore({ where }: ComposerButtonProps) {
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
