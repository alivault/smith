import { componentOf } from "@earendil-works/pi-roam/v1/web"
import {
  ComposerFooterView,
  type ComposerFooterViewProps,
} from "@earendil-works/pi-roam/v1/web/transcript"
import { FieldRows } from "./field.tsx"
import { pictures } from "./pictures.tsx"
import { running } from "./running.tsx"
import "./composer.css"

// Arrange the live native elements, not copies of their state. Roam still owns
// permissions, picker refs and shortcuts, location errors, meters and popovers.
function Footer({ pickers, location, figures }: ComposerFooterViewProps) {
  return (
    <div
      data-smith-ui=""
      data-smith-composer-footer=""
      className="flex max-w-full min-w-0 flex-auto items-center gap-x-0.5 overflow-visible font-sans text-sm text-muted-foreground"
    >
      <FieldRows />
      <div className="flex max-w-full min-w-0 items-center gap-0.5 empty:hidden">
        {pickers}
      </div>
      {figures}
      <div className="ms-auto flex min-w-0 items-center empty:hidden">
        {location}
      </div>
    </div>
  )
}
export const composerComponents = [
  componentOf(ComposerFooterView, Footer, { replaces: true }),
  running,
  ...pictures,
]
