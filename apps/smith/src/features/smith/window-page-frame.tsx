import * as React from "react"

import { SquarePenIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  SidebarInset,
  SidebarPaneRowStart,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar"
import { TitleTooltip } from "@/components/ui/tooltip"
import {
  appShortcut,
  formatShortcutLabel,
} from "@/features/smith/keyboard-shortcuts"
import {
  findWindowPage,
  useWindowPage,
  useWindowPages,
  type WindowPage,
} from "@/features/smith/window-pages"
import { queueMachineAction } from "@/lib/smith/machine"
import { cn } from "@/lib/utils"

/**
 * The frame of a page of the window (`window-pages.tsx`): a header row as
 * high as the header of the conversation, with the title, the count and the
 * actions, and below it a column in the middle that scrolls.
 *
 * It takes the focus when the page opens. Escape and the shortcut of the page
 * go back to the agent behind it; the shortcuts of the app shell do that
 * (`use-app-shell-shortcuts.ts`), because they know which dialogs are open.
 */
export function WindowPageFrame({
  shownMachineId,
  actions,
  width = "48rem",
  initialFocus,
  onKeyDown,
  className,
  children,
}: {
  shownMachineId: string
  /** At the end of the header row. */
  actions?: React.ReactNode
  /** The greatest width of the column, as a CSS length. */
  width?: string
  /**
   * What gets the focus when the keyboard opened the page, for example its
   * first row. Without it, or when it gives null, the frame gets the focus.
   */
  initialFocus?: () => HTMLElement | null | undefined
  /** Keys in the page, also while the frame has the focus. */
  onKeyDown?: React.KeyboardEventHandler<HTMLElement>
  /** For the column. */
  className?: string
  children: React.ReactNode
}) {
  const { isMobile } = useSidebar()
  const pages = useWindowPages()
  const page = findWindowPage(useWindowPage())
  const titleCount = page?.useTitleCount ?? page?.useCount
  const frameRef = React.useRef<HTMLElement>(null)
  const [byKeyboard] = React.useState(pages.takeKeyboardOpen)
  const focusOnOpen = React.useEffectEvent(() => {
    const target = byKeyboard ? initialFocus?.() : undefined
    ;(target ?? frameRef.current)?.focus({ preventScroll: true })
  })
  React.useLayoutEffect(() => focusOnOpen(), [])
  // The focus was on something that is gone (a dialog, a row that left the
  // list): the keys of the page must go on working.
  React.useEffect(() => {
    const keepFocus = () => {
      if (document.activeElement === document.body)
        frameRef.current?.focus({ preventScroll: true })
    }
    const afterDialog = () => window.setTimeout(keepFocus, 0)
    window.addEventListener("smith:dialog-closed", afterDialog)
    return () => window.removeEventListener("smith:dialog-closed", afterDialog)
  }, [])

  return (
    <SidebarInset
      ref={frameRef}
      tabIndex={-1}
      aria-label={page?.title}
      data-window-page={page?.id}
      onKeyDown={onKeyDown}
      className="min-h-0 overflow-hidden outline-none"
    >
      <div
        className={cn(
          "flex w-full shrink-0 items-center gap-1 border-b border-border/70 p-(--sidebar-gutter)",
          isMobile
            ? "h-[var(--header-height)] pt-[calc(var(--sidebar-gutter)+env(safe-area-inset-top))]"
            : "mt-[env(safe-area-inset-top)] h-12"
        )}
      >
        {isMobile ? (
          <SidebarTrigger className="shrink-0" />
        ) : (
          <SidebarPaneRowStart>
            <NewAgentButton shownMachineId={shownMachineId} />
          </SidebarPaneRowStart>
        )}
        <h1 className="ml-1 flex min-w-0 flex-1 items-baseline gap-2 text-[13px] leading-tight font-semibold">
          <span className="truncate">{page?.title}</span>
          {titleCount ? <TitleCount useCount={titleCount} /> : null}
        </h1>
        <div className="flex shrink-0 items-center gap-1">{actions}</div>
      </div>
      <div className="safe-scroll-end min-h-0 flex-1 overflow-y-auto">
        <div
          className={cn("mx-auto w-full px-4 py-6 max-md:px-2", className)}
          style={{ maxWidth: width }}
        >
          {children}
        </div>
      </div>
    </SidebarInset>
  )
}

/** The hook of a page; a page never changes to another in one frame. */
function TitleCount({
  useCount,
}: {
  useCount: NonNullable<WindowPage["useCount"]>
}) {
  const count = useCount()
  return count > 0 ? (
    <span
      data-window-page-count
      className="font-normal text-muted-foreground tabular-nums"
    >
      {count}
    </span>
  ) : null
}

/** As in the header of the conversation, where no sidebar has it. */
function NewAgentButton({ shownMachineId }: { shownMachineId: string }) {
  return (
    <TitleTooltip title="New agent" kbd={formatShortcutLabel(appShortcut("N"))}>
      <Button
        size="icon"
        variant="ghost"
        className="shrink-0"
        aria-label="New agent"
        onClick={() =>
          queueMachineAction(shownMachineId, { type: "new-agent" })
        }
      >
        <SquarePenIcon />
      </Button>
    </TitleTooltip>
  )
}
