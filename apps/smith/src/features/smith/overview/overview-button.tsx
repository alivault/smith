import { DiagramFlowHorizontalIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { useSidebar } from "@/components/ui/sidebar"
import { TitleTooltip } from "@/components/ui/tooltip"
import {
  appShortcut,
  formatShortcutLabel,
} from "@/features/smith/keyboard-shortcuts"
import { SidebarRowButton } from "@/features/smith/sidebar"
import { stripTooltips } from "@/features/smith/sidebar-strip-tooltips"
import { queueMachineAction } from "@/lib/smith/machine"
import { cn } from "@/lib/utils"

const ACTIVE_CLASS =
  "bg-sidebar-accent text-sidebar-accent-foreground hover:bg-sidebar-accent"

export function OverviewButton({
  shownMachineId,
  isShown,
  iconOnly = false,
}: {
  shownMachineId: string
  isShown: boolean
  iconOnly?: boolean
}) {
  const { isMobile, setOpenMobile } = useSidebar()
  const props = {
    "aria-current": isShown ? ("page" as const) : undefined,
    "data-overview-button": "",
    onClick: () => {
      if (isMobile) setOpenMobile(false)
      if (!isShown)
        queueMachineAction(shownMachineId, { type: "open-overview" })
    },
  }
  if (!iconOnly)
    return (
      <SidebarRowButton className={cn(isShown && ACTIVE_CLASS)} {...props}>
        <DiagramFlowHorizontalIcon />
        Overview
      </SidebarRowButton>
    )
  return (
    <TitleTooltip
      title="Overview"
      side="right"
      kbd={formatShortcutLabel(appShortcut("H"))}
      group={stripTooltips}
    >
      <Button
        variant="ghost"
        size="icon"
        aria-label="Overview"
        className={cn(
          "hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground",
          isShown && ACTIVE_CLASS
        )}
        {...props}
      >
        <DiagramFlowHorizontalIcon />
      </Button>
    </TitleTooltip>
  )
}
