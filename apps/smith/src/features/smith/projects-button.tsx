import { FoldersIcon } from "lucide-react"

import {
  SidebarViewButton,
  type SidebarViewButtonProps,
} from "@/features/smith/sidebar-view-button"

export function ProjectsButton(props: SidebarViewButtonProps) {
  return (
    <SidebarViewButton
      {...props}
      title="Projects"
      icon={<FoldersIcon />}
      shortcut="G"
      action={{ type: "open-projects" }}
    />
  )
}
