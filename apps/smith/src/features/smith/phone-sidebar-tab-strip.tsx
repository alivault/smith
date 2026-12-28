import * as React from "react"
import { createPortal } from "react-dom"

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { PaneTab } from "@/features/smith/pane-tab"
import { useDirtyProjectFilePaths } from "@/features/smith/project-file-edits"
import { ProjectFileIconSprite } from "@/features/smith/right-sidebar-file-icons"
import type { GitCommitDiffTab } from "@/features/smith/right-sidebar-types"
import {
  AddTabButton,
  CommitDiffTab,
  FileTab,
  TabSeparator,
  type AddableTab,
} from "@/features/smith/sidebar-document-tabs"
import {
  commitDiffTabRowItem,
  fileTabRowItem,
  type SidebarTabItem,
  type TabRowItem,
} from "@/features/smith/tab-row"
import { useMachineId } from "@/lib/smith/machine-context"

export type PhoneToolTab = {
  item: SidebarTabItem
  icon: React.ReactNode
  /** A dot on the tab. The text is for screen readers. */
  indicator?: string
  label: string
  onClose?: () => void
}

type CloseGroup = {
  onClose: () => void
  onCloseOthers?: () => void
  onCloseToRight?: () => void
  onCloseAll: () => void
}

/** A tab with the close actions of its group in a context menu. */
function WithCloseMenu({
  children,
  onClose,
  onCloseAll,
  onCloseOthers,
  onCloseToRight,
  withRight = false,
}: CloseGroup & { children: React.ReactElement; withRight?: boolean }) {
  return (
    <ContextMenu>
      <ContextMenuTrigger render={children} />
      <ContextMenuContent className="w-44">
        <ContextMenuItem onClick={onClose}>Close</ContextMenuItem>
        <ContextMenuItem disabled={!onCloseOthers} onClick={onCloseOthers}>
          Close others
        </ContextMenuItem>
        {withRight ? (
          <ContextMenuItem disabled={!onCloseToRight} onClick={onCloseToRight}>
            Close to the right
          </ContextMenuItem>
        ) : null}
        <ContextMenuSeparator />
        <ContextMenuItem onClick={onCloseAll}>Close all</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

/**
 * The phone layout has one tab row for the page. The sidebar draws its tabs
 * into `rowSlot`, an element of that row (null: the row is not there yet).
 * The row is for a touch screen: no drag, and the close button shows on the
 * selected tab only.
 */
export function PhoneSidebarTabStrip({
  addableTabs,
  commitDiffTabs,
  cwd,
  filePreviewPath,
  fileTabs,
  onAdd,
  onCloseAllCommitDiffs,
  onCloseAllFiles,
  onCloseCommitDiff,
  onCloseCommitDiffsToRight,
  onCloseFile,
  onCloseFilesToRight,
  onCloseOtherCommitDiffs,
  onCloseOtherFiles,
  onOpenFileDialog,
  onPinFile,
  onSelect,
  rowSlot,
  selected,
  toolTabs,
}: {
  addableTabs: ReadonlyArray<AddableTab>
  commitDiffTabs: Array<GitCommitDiffTab>
  /** The directory of the file tabs. It finds files with unsaved changes. */
  cwd: string
  filePreviewPath: string
  fileTabs: Array<string>
  onAdd: (item: SidebarTabItem) => void
  onCloseAllCommitDiffs: () => void
  onCloseAllFiles: () => void
  onCloseCommitDiff: (key: string) => void
  onCloseCommitDiffsToRight: (key: string) => void
  onCloseFile: (path: string) => void
  onCloseFilesToRight: (path: string) => void
  onCloseOtherCommitDiffs: (key: string) => void
  onCloseOtherFiles: (path: string) => void
  onOpenFileDialog: () => void
  onPinFile: (path: string) => void
  onSelect: (item: TabRowItem) => void
  rowSlot: HTMLElement | null
  selected: TabRowItem
  toolTabs: ReadonlyArray<PhoneToolTab>
}) {
  const machineId = useMachineId()
  const dirtyFilePaths = useDirtyProjectFilePaths(machineId, cwd)
  if (!rowSlot) return null

  // "Others" of a tool are the other tools that close, the files and the
  // commit diffs.
  const closeOtherTools = (keep?: SidebarTabItem) => {
    for (const tab of toolTabs) if (tab.item !== keep) tab.onClose?.()
    if (fileTabs.length > 0) onCloseAllFiles()
    if (commitDiffTabs.length > 0) onCloseAllCommitDiffs()
    if (keep) onSelect(keep)
  }
  const hasDocuments = fileTabs.length > 0 || commitDiffTabs.length > 0

  return createPortal(
    <>
      {hasDocuments ? <ProjectFileIconSprite /> : null}
      {toolTabs.map(({ item, onClose, ...tab }) => {
        const node = (
          <PaneTab
            key={item}
            {...tab}
            active={selected === item}
            onClose={onClose}
            onSelect={() => onSelect(item)}
            touch
          />
        )
        return onClose ? (
          <WithCloseMenu
            key={item}
            onClose={onClose}
            onCloseAll={() => closeOtherTools()}
            onCloseOthers={() => closeOtherTools(item)}
          >
            {node}
          </WithCloseMenu>
        ) : (
          node
        )
      })}
      {hasDocuments ? <TabSeparator /> : null}
      {fileTabs.map((path, index) => {
        const item = fileTabRowItem(path)
        return (
          <WithCloseMenu
            key={item}
            onClose={() => onCloseFile(path)}
            onCloseAll={onCloseAllFiles}
            onCloseOthers={
              fileTabs.length > 1 ? () => onCloseOtherFiles(path) : undefined
            }
            onCloseToRight={
              index < fileTabs.length - 1
                ? () => onCloseFilesToRight(path)
                : undefined
            }
            withRight
          >
            <FileTab
              active={selected === item}
              dirty={dirtyFilePaths.includes(path)}
              onClose={() => onCloseFile(path)}
              onPin={() => onPinFile(path)}
              onSelect={() => onSelect(item)}
              path={path}
              preview={filePreviewPath === path}
              touch
            />
          </WithCloseMenu>
        )
      })}
      {commitDiffTabs.map((tab, index) => {
        const item = commitDiffTabRowItem(tab.key)
        return (
          <WithCloseMenu
            key={item}
            onClose={() => onCloseCommitDiff(tab.key)}
            onCloseAll={onCloseAllCommitDiffs}
            onCloseOthers={
              commitDiffTabs.length > 1
                ? () => onCloseOtherCommitDiffs(tab.key)
                : undefined
            }
            onCloseToRight={
              index < commitDiffTabs.length - 1
                ? () => onCloseCommitDiffsToRight(tab.key)
                : undefined
            }
            withRight
          >
            <CommitDiffTab
              active={selected === item}
              onClose={() => onCloseCommitDiff(tab.key)}
              onSelect={() => onSelect(item)}
              tab={tab}
              touch
            />
          </WithCloseMenu>
        )
      })}
      <AddTabButton
        onAdd={onAdd}
        onOpenFileDialog={onOpenFileDialog}
        tabs={addableTabs}
        touch
      />
    </>,
    rowSlot
  )
}
