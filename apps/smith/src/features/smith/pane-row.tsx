/**
 * The parts of the top row of a desktop pane that the tab strips and the
 * header of the conversation share. The header is made far from the panes
 * (app-shell.tsx), so it reads its place from a context.
 */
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

/**
 * What the button at the end of the row does: show the pane alone, show the
 * hidden panes again, or open a pane beside a lone conversation.
 */
export type PaneView = "maximize" | "minimize" | "open"

export type PaneRow = {
  /** The row is in the corner of the window's sidebar button. */
  corner: boolean
  /** Undefined for a lone pane that has more tabs. */
  view?: PaneView
  /** The conversation. The key of its button also works in other panes. */
  main: boolean
  onView: () => void
}

/** The row that the header of the conversation is; null below a tab strip. */
const ConversationRowContext = React.createContext<PaneRow | null>(null)
export const ConversationRowProvider = ConversationRowContext.Provider

export function useConversationRow() {
  return React.useContext(ConversationRowContext)
}

/** The start of the row: the space of the sidebar button, and New agent. */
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

/** The button at the end of the row. */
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

/** The title of a lone conversation moves it, as its tab does. */
export function ConversationDragHandle(props: React.ComponentProps<"div">) {
  const { listeners, setNodeRef } = useDraggable({ id: "conversation" })
  return <div {...props} ref={setNodeRef} {...listeners} />
}
