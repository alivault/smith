/**
 * The path bar of the file tree (Back, Forward, the folder's breadcrumbs,
 * Up, and Home), and the folders of the tree outside the agent's folder,
 * which load one at a time.
 */
import * as React from "react"
import { useQueries } from "@tanstack/react-query"
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChevronDownIcon,
  ChevronsDownUpIcon,
  FolderIcon,
  HouseIcon,
} from "lucide-react"

import {
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { TitleTooltip } from "@/components/ui/tooltip"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import {
  browseTreeRows,
  treeAncestorFolders,
  type TreeFolderState,
} from "@/features/smith/file-tree-browse"
import { formatShortcutLabel } from "@/features/smith/keyboard-shortcuts"
import { smithQueryKeys } from "@/features/smith/query-keys"
import { getErrorMessage } from "@/features/smith/right-sidebar-shared"
import type { ProjectFileListResponse } from "@/lib/smith/api"
import {
  canGoBack,
  canGoForward,
  collapseBreadcrumbs,
  treeBreadcrumbs,
  type FileTreeHistory,
} from "@/lib/smith/file-tree-nav"

type ProjectFileListData = Extract<ProjectFileListResponse, { ok: true }>

const FOLDER_LIST_STALE_TIME_MS = 1000 * 30
const FOLDER_LIST_GC_TIME_MS = 1000 * 60 * 10

export const FILE_TREE_BACK_SHORTCUT = "Mod+["
export const FILE_TREE_FORWARD_SHORTCUT = "Mod+]"
const BACK_LABEL = formatShortcutLabel(FILE_TREE_BACK_SHORTCUT)
const FORWARD_LABEL = formatShortcutLabel(FILE_TREE_FORWARD_SHORTCUT)

/** An absolute folder and a folder path from it ("src/"). */
export function joinTreeFolder(root: string, folder: string) {
  const inside = folder.replace(/\/+$/, "")
  if (!inside) return root
  return root === "/" ? `/${inside}` : `${root}/${inside}`
}

export function folderListQueryOptions({
  machineId,
  viewerContextId,
  dir,
}: {
  machineId: string
  viewerContextId: string
  dir: string
}) {
  return {
    queryKey: smithQueryKeys.projectFileList(viewerContextId, dir),
    queryFn: () =>
      fetchJson<ProjectFileListData>(
        buildRequestUrl(`/api/files/list?dir=${encodeURIComponent(dir)}`, {
          machineId,
          contextId: viewerContextId,
        })
      ),
    staleTime: FOLDER_LIST_STALE_TIME_MS,
    gcTime: FOLDER_LIST_GC_TIME_MS,
    retry: false,
  }
}

function sameStrings(left: Array<string>, right: Array<string>) {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  )
}

/**
 * The tree of a folder outside the agent's folder. The folder and the
 * folders that the user opens load one at a time; so do the folders above
 * `selectedPath` (a path from `root`), so the tree can show that file.
 */
export function useBrowseTree({
  machineId,
  viewerContextId,
  root,
  selectedPath,
  enabled,
}: {
  machineId: string
  viewerContextId: string
  root: string
  selectedPath: string
  enabled: boolean
}) {
  const [opened, setOpened] = React.useState<Array<string>>([])
  const folders = [
    ...new Set([...treeAncestorFolders(selectedPath), ...opened]),
  ]
  const queries = useQueries({
    queries: folders.map((folder) => ({
      ...folderListQueryOptions({
        machineId,
        viewerContextId,
        dir: joinTreeFolder(root, folder),
      }),
      enabled,
    })),
  })
  const states = new Map<string, TreeFolderState>()
  folders.forEach((folder, index) => {
    const query = queries[index]
    if (!query) return
    states.set(folder, {
      entries: query.data?.entries,
      truncated: query.data?.truncated,
      error: query.error
        ? getErrorMessage(query.error, "Could not load")
        : undefined,
    })
  })
  const rows = browseTreeRows(states)
  // The tree resets its rows when the array changes: keep the same arrays
  // while the rows are the same.
  const pathsRef = React.useRef(rows.paths)
  if (!sameStrings(pathsRef.current, rows.paths)) pathsRef.current = rows.paths
  const unloadedRef = React.useRef(rows.unloaded)
  if (!sameStrings(unloadedRef.current, rows.unloaded))
    unloadedRef.current = rows.unloaded

  const rootQuery = queries[0]
  const openFolders = React.useCallback((paths: Array<string>) => {
    setOpened((current) => {
      const added = paths.filter((path) => !current.includes(path))
      return added.length > 0 ? [...current, ...added] : current
    })
  }, [])

  return {
    paths: pathsRef.current,
    files: rows.files,
    unloaded: unloadedRef.current,
    openFolders,
    total: rootQuery?.data?.total,
    pending: Boolean(rootQuery?.isPending && !rootQuery.data),
    error: rootQuery?.error ?? null,
  }
}

function PathBarButton({
  label,
  kbd,
  compact,
  disabled,
  onClick,
  children,
}: {
  label: string
  kbd?: string
  /** On a phone, the button is larger. */
  compact: boolean
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <TitleTooltip title={label} kbd={kbd}>
      <Button
        type="button"
        variant="ghost"
        size={compact ? "icon" : "icon-sm"}
        aria-label={label}
        className="shrink-0"
        disabled={disabled}
        onClick={onClick}
      >
        {children}
      </Button>
    </TitleTooltip>
  )
}

/**
 * The one row above the tree: Back and Forward through the folders that the
 * tree showed, the parts of the folder's path (each opens its folder), Home
 * while the tree shows another folder than the agent's, and Collapse all. On a
 * phone, Back and Forward are in a menu. "Open File…" is in the menu of the "+" button.
 */
export function FileTreePathBar({
  root,
  cwd,
  history,
  compact = false,
  onCollapseAll,
  onNavigate,
  onBack,
  onForward,
}: {
  root: string
  cwd: string
  history: FileTreeHistory | null
  /** Put Back and Forward in a menu, and show fewer path parts. */
  compact?: boolean
  /** Null while no folder is open. */
  onCollapseAll: (() => void) | null
  onNavigate: (folder: string) => void
  onBack: () => void
  onForward: () => void
}) {
  const crumbs = treeBreadcrumbs(root)
  const { head, hidden, tail } = collapseBreadcrumbs(crumbs, compact ? 3 : 4)
  const back = canGoBack(history)
  const forward = canGoForward(history)
  const shown = [...head, ...(hidden.length > 0 ? [null] : []), ...tail]

  return (
    <div className="@container/pathbar flex shrink-0 items-center gap-0.5 border-b border-border/70 p-2">
      {compact ? (
        <DropdownMenu>
          <TitleTooltip title="Back and Forward">
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Back and Forward"
                  disabled={!back && !forward}
                />
              }
            >
              <ArrowLeftIcon />
            </DropdownMenuTrigger>
          </TitleTooltip>
          <DropdownMenuContent align="start" className="w-40">
            <DropdownMenuItem disabled={!back} onClick={onBack}>
              <ArrowLeftIcon />
              <span>Back</span>
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!forward} onClick={onForward}>
              <ArrowRightIcon />
              <span>Forward</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <>
          <PathBarButton
            label="Back"
            compact={compact}
            kbd={BACK_LABEL}
            disabled={!back}
            onClick={onBack}
          >
            <ArrowLeftIcon />
          </PathBarButton>
          <PathBarButton
            label="Forward"
            compact={compact}
            kbd={FORWARD_LABEL}
            disabled={!forward}
            onClick={onForward}
          >
            <ArrowRightIcon />
          </PathBarButton>
        </>
      )}
      {/* Narrow: the folder's name, with its path in a menu (as the title
          of a Finder window). Wide: the breadcrumbs. */}
      <FolderPathMenu
        crumbs={crumbs}
        className="flex @[22rem]/pathbar:hidden"
        onNavigate={onNavigate}
      />
      <Breadcrumb
        title={root}
        className="hidden min-w-0 flex-1 overflow-hidden px-1 @[22rem]/pathbar:block"
      >
        <BreadcrumbList className="flex-nowrap gap-0.5 font-mono text-xs whitespace-nowrap sm:gap-0.5">
          {shown.map((crumb, index) => {
            const separator =
              index > 0 && shown[index - 1]?.label !== "/" ? (
                <BreadcrumbSeparator className="text-muted-foreground/60" />
              ) : null
            if (!crumb) {
              return (
                <React.Fragment key="hidden">
                  {separator}
                  <BreadcrumbItem className="shrink-0">
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <button
                            type="button"
                            aria-label="Show the hidden folders of the path"
                            className="inline-flex items-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
                          />
                        }
                      >
                        <BreadcrumbEllipsis className="size-5" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="min-w-40">
                        {hidden.map((item) => (
                          <DropdownMenuItem
                            key={item.path}
                            onClick={() => onNavigate(item.path)}
                          >
                            <span className="truncate font-mono text-xs">
                              {item.label}
                            </span>
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </BreadcrumbItem>
                </React.Fragment>
              )
            }
            const last = index === shown.length - 1
            return (
              <React.Fragment key={crumb.path}>
                {separator}
                <BreadcrumbItem className="min-w-0 shrink">
                  {last ? (
                    <BreadcrumbPage
                      title={crumb.path}
                      className="block max-w-48 truncate px-1 font-mono text-xs font-medium"
                    >
                      {crumb.label}
                    </BreadcrumbPage>
                  ) : (
                    <button
                      type="button"
                      title={crumb.path}
                      className="block max-w-32 truncate rounded-sm px-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      onClick={() => onNavigate(crumb.path)}
                    >
                      {crumb.label}
                    </button>
                  )}
                </BreadcrumbItem>
              </React.Fragment>
            )
          })}
        </BreadcrumbList>
      </Breadcrumb>
      {cwd && root !== cwd ? (
        <PathBarButton
          label="Agent's folder"
          compact={compact}
          onClick={() => onNavigate(cwd)}
        >
          <HouseIcon />
        </PathBarButton>
      ) : null}
      <PathBarButton
        label="Collapse all folders"
        compact={compact}
        disabled={!onCollapseAll}
        onClick={() => onCollapseAll?.()}
      >
        <ChevronsDownUpIcon />
      </PathBarButton>
    </div>
  )
}

/**
 * The folder's name as a button; its menu lists the folders above it, the
 * nearest first. For a narrow path bar, where the breadcrumbs do not fit.
 */
function FolderPathMenu({
  crumbs,
  className,
  onNavigate,
}: {
  crumbs: ReturnType<typeof treeBreadcrumbs>
  className?: string
  onNavigate: (folder: string) => void
}) {
  const current = crumbs.at(-1)
  if (!current) return <div className="min-w-0 flex-1" />
  const above = crumbs.slice(0, -1).reverse()
  return (
    <div className={`min-w-0 flex-1 px-0.5 ${className ?? ""}`}>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              title={current.path}
              aria-label={`Folder ${current.label}: show the folders above it`}
              disabled={above.length === 0}
              className="flex max-w-full min-w-0 items-center gap-1 rounded-sm px-1 py-0.5 font-mono text-xs font-medium hover:bg-muted disabled:hover:bg-transparent"
            />
          }
        >
          <span className="truncate">{current.label}</span>
          {above.length > 0 ? (
            <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" />
          ) : null}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-w-72 min-w-40">
          {above.map((item) => (
            <DropdownMenuItem
              key={item.path}
              title={item.path}
              onClick={() => onNavigate(item.path)}
            >
              {item.label === "~" ? <HouseIcon /> : <FolderIcon />}
              <span className="truncate font-mono text-xs">{item.label}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
