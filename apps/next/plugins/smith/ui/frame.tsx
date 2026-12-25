import { useDialog } from "@earendil-works/pi-roam/v1/web/kit"
import type { ReactNode } from "react"
import { Button } from "./button.tsx"
import { Surface, SurfaceClose, SurfaceTitle } from "./dialog.tsx"
import { XIcon } from "./icons.ts"
import { cn } from "./utils.ts"

/** A dialog with a title, for a form or a question. */
export function Frame({
  title,
  onClose,
  busy,
  children,
  phone = "content",
}: {
  title: string
  onClose: () => void
  busy: boolean
  phone?: "content" | "full"
  children: (close: () => void) => ReactNode
}) {
  const { sheet, open } = useDialog(onClose)
  if (!open) return null
  const close = () => sheet.close()
  return (
    <Surface
      onClose={close}
      busy={busy}
      phone={phone}
      data={{ "data-smith-git-dialog": "" }}
    >
      <header className="flex shrink-0 items-center justify-between gap-3 px-4 pt-3 pb-2">
        <SurfaceTitle>{title}</SurfaceTitle>
        <SurfaceClose onClick={close} disabled={busy} />
      </header>
      {children(close)}
    </Surface>
  )
}
export const footer =
  "flex shrink-0 flex-wrap justify-end gap-2 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom,0px))]"

export type Outcome = { text: string; bad: boolean }
/** What an action did, or why it didn't. */
export function Said({
  said,
  onClear,
}: {
  said: Outcome | undefined
  onClear: () => void
}) {
  if (!said) return null
  return (
    <div
      role={said.bad ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2 px-4 pb-2 text-xs leading-4",
        said.bad ? "text-destructive" : "text-muted-foreground"
      )}
    >
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {said.text}
      </span>
      {said.bad && (
        <Button
          variant="ghost"
          size="icon-xs"
          className="-my-1 text-current"
          aria-label="Dismiss"
          onClick={onClear}
        >
          <XIcon />
        </Button>
      )}
    </div>
  )
}
