import * as React from "react"

import { InboxIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { useSidebar } from "@/components/ui/sidebar"
import { TitleTooltip } from "@/components/ui/tooltip"
import { emitSmithEvent, useSmithEvent } from "@/features/smith/agent/events"
import { inboxLabel } from "@/features/smith/inbox-model"
import { useInboxItems } from "@/features/smith/inbox-state"
import {
  appShortcut,
  formatShortcutLabel,
} from "@/features/smith/keyboard-shortcuts"
import { SidebarRowButton } from "@/features/smith/sidebar"
import { stripTooltips } from "@/features/smith/sidebar-strip-tooltips"
import { preloadableLazy } from "@/lib/preloadable-lazy"
import { cn } from "@/lib/utils"
import { whenIdle } from "@/lib/when-idle"

const inboxPalette = preloadableLazy(async () => {
  const module = await import("@/features/smith/inbox-palette")
  return module.InboxPalette
})

function preloadInboxPalette() {
  void inboxPalette.preload().catch(() => undefined)
}

export function openInboxPalette() {
  emitSmithEvent("smith:open-inbox", {})
}

/** Mounted once in the route: the inbox palette (`smith:open-inbox`). */
export function InboxController({
  shownMachineId,
}: {
  shownMachineId: string
}) {
  const [palette, setPalette] = React.useState<{
    key: number
    open: boolean
  }>()
  useSmithEvent("smith:open-inbox", () =>
    setPalette({ key: Date.now(), open: true })
  )
  React.useEffect(() => whenIdle(preloadInboxPalette), [])
  if (!palette) return null
  return (
    <React.Suspense>
      <inboxPalette.Component
        key={palette.key}
        open={palette.open}
        onOpenChange={(open) => setPalette({ ...palette, open })}
        shownMachineId={shownMachineId}
      />
    </React.Suspense>
  )
}

/**
 * The button of the inbox: a row below New agent in the open sidebar, or an
 * icon in the strip. The window draws it, because the inbox is not of one
 * machine.
 */
export function InboxButton({
  iconOnly = false,
}: {
  /** The button of the icon strip. */
  iconOnly?: boolean
}) {
  const { isMobile, setOpenMobile } = useSidebar()
  const count = useInboxItems().length
  const props = {
    "aria-label": inboxLabel(count),
    "aria-haspopup": "dialog" as const,
    "data-inbox-button": "",
    onClick: () => {
      if (isMobile) setOpenMobile(false)
      openInboxPalette()
    },
    onPointerEnter: preloadInboxPalette,
  }
  const badge =
    count > 0 ? (
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none flex items-center justify-center rounded-full bg-primary px-1 leading-none font-semibold text-primary-foreground tabular-nums",
          iconOnly
            ? "absolute top-0 right-0 h-3.5 min-w-3.5 text-[9px]"
            : "ml-auto h-4 min-w-4 text-[10px]"
        )}
      >
        {count > 99 ? "99+" : count}
      </span>
    ) : null
  return (
    <TitleTooltip
      title="Inbox"
      side="right"
      kbd={formatShortcutLabel(appShortcut("I"))}
      group={iconOnly ? stripTooltips : undefined}
    >
      {iconOnly ? (
        <Button
          variant="ghost"
          size="icon"
          className="relative hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground"
          {...props}
        >
          <InboxIcon
            className={cn(
              // Around the left end of the badge, which grows to the left.
              count > 0 && "cutout [--cutout-r:9px]",
              count > 9 ? "[--cutout-at:11px_0px]" : "[--cutout-at:16px_0px]"
            )}
          />
          {badge}
        </Button>
      ) : (
        <SidebarRowButton {...props}>
          <InboxIcon />
          Inbox
          {badge}
        </SidebarRowButton>
      )}
    </TitleTooltip>
  )
}
