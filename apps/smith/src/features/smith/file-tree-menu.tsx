import * as React from "react"

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { emitSmithEvent } from "@/features/smith/agent/events"
import { requestChangedFileReveal } from "@/features/smith/changed-file-reveal"
import { chooseChangesScope } from "@/features/smith/changes-scope"
import {
  fileMention,
  fileTreeMenuTarget,
} from "@/features/smith/file-tree-menu-model"
import { GIT_CHANGES_TAB } from "@/features/smith/plugins/git-tabs"
import { useIsMobile } from "@/hooks/use-mobile"
import { copyTextToClipboard } from "@/lib/clipboard"
import { useMachineId } from "@/lib/smith/machine-context"
import { toast } from "@/lib/smith/toast"

const MENU_ROW_ATTRIBUTE = "data-smith-menu-row"

export const FILE_TREE_MENU_ROW_CSS = `
  [data-item-path][${MENU_ROW_ATTRIBUTE}] {
    background: var(--accent);
    color: var(--accent-foreground);
  }
`

type OpenRow = {
  path: string
  isDeleted: boolean
  isChanged: boolean
}

function eventRow(event: React.SyntheticEvent) {
  for (const target of event.nativeEvent.composedPath())
    if (target instanceof Element && target.hasAttribute("data-item-path"))
      return target
  return null
}

async function copyPath(path: string) {
  try {
    await copyTextToClipboard(path)
    toast.success("Copied path", { description: path })
  } catch {
    toast.error("Could not copy the path")
  }
}

export function FileTreeMenu({
  root,
  cwd,
  statusOf,
  onOpenInNewTab,
  onShowFolder,
  children,
}: {
  root: string
  cwd: string
  statusOf: (path: string) => string | undefined
  onOpenInNewTab: (path: string) => void
  onShowFolder?: (folder: string) => void
  children: React.ReactElement
}) {
  const machineId = useMachineId()
  const isMobile = useIsMobile()
  const pressedRef = React.useRef<Element | null>(null)
  const markedRef = React.useRef<Element | null>(null)
  const mentionRef = React.useRef("")
  const [row, setRow] = React.useState<OpenRow | null>(null)

  const markRow = (next: Element | null) => {
    markedRef.current?.removeAttribute(MENU_ROW_ATTRIBUTE)
    next?.setAttribute(MENU_ROW_ATTRIBUTE, "")
    markedRef.current = next
  }

  const keepRow = (event: React.SyntheticEvent) => {
    pressedRef.current = eventRow(event)
    if (pressedRef.current) return
    event.stopPropagation()
    if (event.type === "contextmenu") event.preventDefault()
  }

  const target = row ? fileTreeMenuTarget(row.path, root, cwd) : undefined
  const relativePath = target?.relativePath

  return (
    <ContextMenu
      onOpenChange={(open) => {
        const pressed = open ? pressedRef.current : null
        markRow(pressed)
        if (open) mentionRef.current = ""
        const path = pressed?.getAttribute("data-item-path")
        if (!path) return
        const status = statusOf(path)
        setRow({
          path,
          isDeleted: status === "deleted",
          isChanged: status !== undefined && status !== "ignored",
        })
      }}
      onOpenChangeComplete={(open) => {
        const mention = mentionRef.current
        if (open || !mention) return
        emitSmithEvent("smith:add-file-mention", { machineId, mention })
      }}
    >
      <ContextMenuTrigger
        className="h-full min-h-0"
        onContextMenuCapture={keepRow}
        onTouchStartCapture={keepRow}
      >
        {children}
      </ContextMenuTrigger>
      {target && row ? (
        <ContextMenuContent
          className="w-48"
          finalFocus={() => !mentionRef.current}
        >
          <ContextMenuItem
            onClick={() => {
              mentionRef.current = fileMention(target)
            }}
          >
            Add to Prompt
          </ContextMenuItem>
          {!target.isFolder && !row.isDeleted && !isMobile ? (
            <ContextMenuItem onClick={() => onOpenInNewTab(row.path)}>
              Open in New Tab
            </ContextMenuItem>
          ) : null}
          {!target.isFolder && row.isChanged && relativePath ? (
            <ContextMenuItem
              onClick={() => {
                chooseChangesScope("uncommitted")
                requestChangedFileReveal({ machineId, cwd, path: relativePath })
                emitSmithEvent("smith:open-sidebar-tab", {
                  tab: GIT_CHANGES_TAB,
                })
              }}
            >
              Show Changes
            </ContextMenuItem>
          ) : null}
          {target.isFolder && onShowFolder ? (
            <ContextMenuItem onClick={() => onShowFolder(target.absolutePath)}>
              Show Only This Folder
            </ContextMenuItem>
          ) : null}
          <ContextMenuSeparator />
          <ContextMenuItem onClick={() => void copyPath(target.absolutePath)}>
            Copy Path
          </ContextMenuItem>
          {relativePath ? (
            <ContextMenuItem onClick={() => void copyPath(relativePath)}>
              Copy Relative Path
            </ContextMenuItem>
          ) : null}
        </ContextMenuContent>
      ) : null}
    </ContextMenu>
  )
}
