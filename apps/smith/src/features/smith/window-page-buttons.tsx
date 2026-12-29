import * as React from "react"

import { Button } from "@/components/ui/button"
import { useSidebar } from "@/components/ui/sidebar"
import { TitleTooltip } from "@/components/ui/tooltip"
import {
  appShortcut,
  formatShortcutLabel,
} from "@/features/smith/keyboard-shortcuts"
import { SidebarRowButton } from "@/features/smith/sidebar"
import { stripTooltips } from "@/features/smith/sidebar-strip-tooltips"
import {
  useWindowPage,
  useWindowPages,
  WINDOW_PAGES,
  type WindowPage,
} from "@/features/smith/window-pages"
import { cn } from "@/lib/utils"

/**
 * The buttons of the pages of the window: rows below New agent in the open
 * sidebar, or icons in the strip. The window draws them, because a page is
 * not of one machine. Pages with `inFooter` are in the footer (`sidebar.tsx`).
 */
export function WindowPageButtons({
  iconOnly = false,
}: {
  /** The buttons of the icon strip. */
  iconOnly?: boolean
}) {
  return WINDOW_PAGES.filter((page) => !page.inFooter).map((page) => (
    <WindowPageButton key={page.id} page={page} iconOnly={iconOnly} />
  ))
}

const noCount = () => 0
const noAttention = () => undefined
const CURRENT_CLASS =
  "aria-[current]:bg-sidebar-accent aria-[current]:text-sidebar-accent-foreground"

function WindowPageButton({
  page,
  iconOnly,
}: {
  page: WindowPage
  iconOnly: boolean
}) {
  const { isMobile, setOpenMobile } = useSidebar()
  const pages = useWindowPages()
  const isCurrent = useWindowPage() === page.id
  const usePageCount = page.useCount ?? noCount
  const count = usePageCount()
  const usePageAttention = page.useAttention ?? noAttention
  const attention = usePageAttention()
  const Icon = page.icon
  const props = {
    "aria-label": [page.label?.(count) ?? page.title, attention]
      .filter(Boolean)
      .join(", "),
    "aria-current": isCurrent ? ("page" as const) : undefined,
    "data-window-page-button": page.id,
    onClick: (event: React.MouseEvent) => {
      // A click without a pointer is a key.
      pages.open(page.id, { byKeyboard: event.detail === 0 })
      if (isMobile) setOpenMobile(false)
    },
    onPointerEnter: () => void page.preload(),
  }
  const badge =
    count > 0 ? (
      <span
        aria-hidden="true"
        data-window-page-badge
        className={cn(
          "pointer-events-none flex items-center justify-center rounded-full bg-primary px-1 leading-none font-semibold text-primary-foreground tabular-nums",
          iconOnly
            ? "absolute top-0 right-0 h-3.5 min-w-3.5 text-[9px] ring-2 ring-sidebar"
            : "ml-auto h-4 min-w-4 text-[10px]"
        )}
      >
        {count > 99 ? "99+" : count}
      </span>
    ) : attention ? (
      <span
        aria-hidden="true"
        data-window-page-attention
        className={cn(
          "pointer-events-none size-2 rounded-full bg-destructive",
          iconOnly
            ? "absolute top-0.5 right-0.5 ring-2 ring-sidebar"
            : "mr-1 ml-auto"
        )}
      />
    ) : null
  return (
    <TitleTooltip
      title={attention ? `${page.title}: ${attention}` : page.title}
      side="right"
      kbd={formatShortcutLabel(appShortcut(page.shortcutKey))}
      group={iconOnly ? stripTooltips : undefined}
    >
      {iconOnly ? (
        <Button
          variant="ghost"
          size="icon"
          className={cn(
            "relative hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground",
            CURRENT_CLASS
          )}
          {...props}
        >
          <Icon />
          {badge}
        </Button>
      ) : (
        <SidebarRowButton className={CURRENT_CLASS} {...props}>
          <Icon />
          {page.title}
          {badge}
        </SidebarRowButton>
      )}
    </TitleTooltip>
  )
}
