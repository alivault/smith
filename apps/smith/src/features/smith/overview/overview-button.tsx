import { DiagramFlowHorizontalIcon } from "lucide-react"

import {
  SidebarViewButton,
  type SidebarViewButtonProps,
} from "@/features/smith/sidebar-view-button"

export function OverviewButton(props: SidebarViewButtonProps) {
  return (
    <SidebarViewButton
      {...props}
      title="Overview"
      icon={<DiagramFlowHorizontalIcon />}
      shortcut="O"
      action={{ type: "open-overview" }}
    />
  )
}
