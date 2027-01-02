import * as React from "react"
import { useDraggable } from "@dnd-kit/core"
import { MaximizeIcon, MinimizeIcon, PanelRightIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { SidebarPaneRowStart } from "@/components/ui/sidebar"
import { TitleTooltip } from "@/components/ui/tooltip"
import {
  expandPaneShortcut,
  formatShortcutLabel,
  sidePanesShortcut,
} from "@/features/smith/keyboard-shortcuts"

export type PaneView = "maximize" | "minimize" | "open"

export type PaneRow = {
  corner: boolean
  view?: PaneView
  main: boolean
  onView: () => void
}

const ConversationRowContext = React.createContext<PaneRow | null>(null)
export const ConversationRowProvider = ConversationRowContext.Provider

export function useConversationRow() {
  return React.useContext(ConversationRowContext)
}

export function PaneRowStart({
  children,
  row,
}: {
  children: React.ReactNode
  row: PaneRow
}) {
  return row.corner ? (
    <SidebarPaneRowStart>{children}</SidebarPaneRowStart>
  ) : null
}

const VIEWS = {
  maximize: { icon: <MaximizeIcon />, label: "Maximize pane" },
  minimize: { icon: <MinimizeIcon />, label: "Minimize pane" },
  open: { icon: <PanelRightIcon />, label: "Open side pane" },
}

export function PaneViewButton({ row }: { row: PaneRow }) {
  if (!row.view) return null
  const { icon, label } = VIEWS[row.view]
  const shortcut =
    row.view === "maximize" && !row.main
      ? expandPaneShortcut
      : sidePanesShortcut
  return (
    <TitleTooltip title={label} kbd={formatShortcutLabel(shortcut)}>
      <Button
        size="icon"
        variant="ghost"
        className="shrink-0"
        aria-label={label}
        onClick={row.onView}
      >
        {icon}
      </Button>
    </TitleTooltip>
  )
}

export function ConversationDragHandle(props: React.ComponentProps<"div">) {
  const { listeners, setNodeRef } = useDraggable({ id: "conversation" })
  return <div {...props} ref={setNodeRef} {...listeners} />
}
