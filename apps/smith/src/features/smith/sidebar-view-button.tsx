import type * as React from "react"

import { Button } from "@/components/ui/button"
import { useSidebar } from "@/components/ui/sidebar"
import { TitleTooltip } from "@/components/ui/tooltip"
import {
  appShortcut,
  formatShortcutLabel,
} from "@/features/smith/keyboard-shortcuts"
import { SidebarRowButton } from "@/features/smith/sidebar"
import { stripTooltips } from "@/features/smith/sidebar-strip-tooltips"
import { queueMachineAction, type MachineAction } from "@/lib/smith/machine"
import { cn } from "@/lib/utils"

const ACTIVE_CLASS =
  "bg-sidebar-accent text-sidebar-accent-foreground hover:bg-sidebar-accent"

export type SidebarViewButtonProps = {
  shownMachineId: string
  isShown: boolean
  iconOnly?: boolean
}

export function SidebarViewButton({
  shownMachineId,
  isShown,
  iconOnly = false,
  title,
  icon,
  shortcut,
  action,
}: SidebarViewButtonProps & {
  title: string
  icon: React.ReactNode
  shortcut: string
  action: MachineAction
}) {
  const { isMobile, setOpenMobile } = useSidebar()
  const props = {
    "aria-current": isShown ? ("page" as const) : undefined,
    "data-view-button": action.type,
    onClick: () => {
      if (isMobile) setOpenMobile(false)
      if (!isShown) queueMachineAction(shownMachineId, action)
    },
  }
  if (!iconOnly)
    return (
      <SidebarRowButton className={cn(isShown && ACTIVE_CLASS)} {...props}>
        {icon}
        {title}
      </SidebarRowButton>
    )
  return (
    <TitleTooltip
      title={title}
      side="right"
      kbd={formatShortcutLabel(appShortcut(shortcut))}
      group={stripTooltips}
    >
      <Button
        variant="ghost"
        size="icon"
        aria-label={title}
        className={cn(
          "hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground",
          isShown && ACTIVE_CLASS
        )}
        {...props}
      >
        {icon}
      </Button>
    </TitleTooltip>
  )
}
