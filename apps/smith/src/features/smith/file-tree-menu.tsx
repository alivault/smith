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
  newEntryFolder,
} from "@/features/smith/file-tree-menu-model"
import type { FileChangeRequest } from "@/features/smith/file-change-dialogs"
import { GIT_CHANGES_TAB } from "@/features/smith/plugins/git-tabs"
import { useRevealInFinder } from "@/features/smith/use-reveal-in-finder"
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

function isInput(event: React.SyntheticEvent) {
  return event.nativeEvent.composedPath()[0] instanceof HTMLInputElement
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
  isEntry,
  onAskFileChange,
  onExpandFolder,
  onOpenInNewTab,
  onShowFolder,
  children,
}: {
  root: string
  cwd: string
  statusOf: (path: string) => string | undefined
  isEntry: (path: string) => boolean
  onAskFileChange?: (request: FileChangeRequest) => void
  onExpandFolder: (path: string) => void
  onOpenInNewTab: (path: string) => void
  onShowFolder?: (folder: string) => void
  children: React.ReactElement
}) {
  const machineId = useMachineId()
  const isMobile = useIsMobile()
  const revealInFinder = useRevealInFinder(cwd)
  const pressedRef = React.useRef<Element | null>(null)
  const markedRef = React.useRef<Element | null>(null)
  const afterCloseRef = React.useRef<(() => void) | null>(null)
  const [row, setRow] = React.useState<OpenRow | null>(null)

  const markRow = (next: Element | null) => {
    markedRef.current?.removeAttribute(MENU_ROW_ATTRIBUTE)
    next?.setAttribute(MENU_ROW_ATTRIBUTE, "")
    markedRef.current = next
  }

  const keepRow = (event: React.SyntheticEvent) => {
    const pressed = eventRow(event)
    const path = pressed?.getAttribute("data-item-path")
    pressedRef.current = pressed
    if (path ? isEntry(path) : onAskFileChange && !isInput(event)) return
    event.stopPropagation()
    if (event.type === "contextmenu" && !isInput(event)) event.preventDefault()
  }

  const target = row ? fileTreeMenuTarget(row.path, root, cwd) : undefined
  const relativePath = target?.relativePath
  const keepsFocus = () => !afterCloseRef.current
  const askAfterClose = (request: FileChangeRequest) => {
    afterCloseRef.current = () => onAskFileChange?.(request)
  }
  const askNewEntry = (kind: "create-file" | "create-folder") => {
    if (!row || !target) return
    askAfterClose({
      kind,
      folder: row.path ? newEntryFolder(target) : root,
      onCreated: () => {
        if (target.isFolder) onExpandFolder(row.path)
      },
    })
  }
  const newItems = onAskFileChange ? (
    <>
      <ContextMenuItem onClick={() => askNewEntry("create-file")}>
        New File…
      </ContextMenuItem>
      <ContextMenuItem onClick={() => askNewEntry("create-folder")}>
        New Folder…
      </ContextMenuItem>
    </>
  ) : null

  return (
    <ContextMenu
      onOpenChange={(open) => {
        const pressed = open ? pressedRef.current : null
        markRow(pressed)
        if (open) afterCloseRef.current = null
        if (!open) return
        const path = pressed?.getAttribute("data-item-path") ?? ""
        const status = statusOf(path)
        setRow({
          path,
          isDeleted: status === "deleted",
          isChanged: status !== undefined && status !== "ignored",
        })
      }}
      onOpenChangeComplete={(open) => {
        if (!open) afterCloseRef.current?.()
      }}
    >
      <ContextMenuTrigger
        className="h-full min-h-0"
        onContextMenuCapture={keepRow}
        onTouchStartCapture={keepRow}
      >
        {children}
      </ContextMenuTrigger>
      {row?.path === "" ? (
        <ContextMenuContent className="w-48" finalFocus={keepsFocus}>
          {newItems}
          {revealInFinder ? (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem onClick={() => revealInFinder(root)}>
                Reveal in Finder
              </ContextMenuItem>
            </>
          ) : null}
        </ContextMenuContent>
      ) : target && row ? (
        <ContextMenuContent className="w-48" finalFocus={keepsFocus}>
          <ContextMenuItem
            onClick={() => {
              afterCloseRef.current = () =>
                emitSmithEvent("smith:add-file-mention", {
                  machineId,
                  mention: fileMention(target),
                })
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
          {newItems && !row.isDeleted ? (
            <>
              <ContextMenuSeparator />
              {newItems}
            </>
          ) : null}
          <ContextMenuSeparator />
          {revealInFinder && !row.isDeleted ? (
            <ContextMenuItem
              onClick={() => revealInFinder(target.absolutePath)}
            >
              Reveal in Finder
            </ContextMenuItem>
          ) : null}
          <ContextMenuItem onClick={() => void copyPath(target.absolutePath)}>
            Copy Path
          </ContextMenuItem>
          {relativePath ? (
            <ContextMenuItem onClick={() => void copyPath(relativePath)}>
              Copy Relative Path
            </ContextMenuItem>
          ) : null}
          {onAskFileChange && !row.isDeleted ? (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem
                onClick={() =>
                  askAfterClose({
                    kind: "rename",
                    path: target.absolutePath,
                    isFolder: target.isFolder,
                  })
                }
              >
                Rename…
              </ContextMenuItem>
              <ContextMenuItem
                variant="destructive"
                onClick={() =>
                  askAfterClose({
                    kind: "delete",
                    path: target.absolutePath,
                    isFolder: target.isFolder,
                  })
                }
              >
                Delete…
              </ContextMenuItem>
            </>
          ) : null}
        </ContextMenuContent>
      ) : null}
    </ContextMenu>
  )
}
