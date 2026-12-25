import { ErrorLine } from "@earendil-works/pi-roam/v1/web"
import type { ReactNode } from "react"
import { LoaderCircleIcon } from "../ui/icons.ts"

// The agent's related side panes can be moved into very small splits. Keep
// the header and its actions in flow; let them wrap instead of clipping.
export function PaneHeader({ children }: { children: ReactNode }) {
  return (
    <header className="box-border flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-0 border-b border-solid border-border/70 px-3.5 py-1 text-xs text-muted-foreground tabular-nums pointer-coarse:min-h-12">
      {children}
    </header>
  )
}

export function PaneNotice({
  children,
  loading = false,
}: {
  children: ReactNode
  loading?: boolean
}) {
  return (
    <p
      data-smith-ui=""
      role="status"
      className="m-0 flex min-w-0 items-start gap-2 px-3.5 py-3 font-sans text-sm leading-5 [overflow-wrap:anywhere] text-muted-foreground"
    >
      {loading && (
        <LoaderCircleIcon
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 animate-spin motion-reduce:animate-none"
        />
      )}
      <span className="min-w-0">{children}</span>
    </p>
  )
}

export function PaneError({ text }: { text: string | undefined }) {
  if (!text) return null
  return (
    <div
      data-smith-ui=""
      className="min-w-0 px-3.5 py-2 [overflow-wrap:anywhere] [&>p]:m-0"
    >
      <ErrorLine text={text} />
    </div>
  )
}
