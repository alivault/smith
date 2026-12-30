import type * as React from "react"
import { FileIcon, PlusIcon, XIcon } from "lucide-react"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { TitleTooltip } from "@/components/ui/tooltip"
import {
  closeOnMiddleClick,
  TAB_CLOSE_BUTTON_CLASS,
  tabStateClass,
  TAB_TOUCH_CLOSE_CLASS,
  TAB_TOUCH_SELECT_CLASS,
  useRevealTabInRow,
} from "@/features/smith/pane-tab"
import { ProjectFileTypeIcon } from "@/features/smith/right-sidebar-file-icons"
import type { SidebarDocument } from "@/features/smith/right-sidebar-types"
import type { SidebarTabItem } from "@/features/smith/tab-row"
import { displayFilePath } from "@/lib/smith/file-paths"
import { cn } from "@/lib/utils"

type DocumentTabProps = {
  active: boolean
  onClose?: () => void
  onSelect?: () => void
  touch?: boolean
} & Omit<React.ComponentProps<"div">, "children" | "onSelect" | "ref">

export function FileTab({
  active,
  dirty = false,
  onClose,
  onPin,
  onSelect,
  path,
  preview,
  touch = false,
  ...rootProps
}: DocumentTabProps & {
  dirty?: boolean
  onPin?: () => void
  path: string
  preview: boolean
}) {
  const revealRef = useRevealTabInRow(active, touch)
  return (
    <div
      {...rootProps}
      {...closeOnMiddleClick(onClose, rootProps)}
      ref={revealRef as React.Ref<HTMLDivElement>}
      className={cn(
        "group/file-tab inline-flex h-8 shrink-0 items-center rounded-md border border-transparent text-sm font-medium transition-colors",
        tabStateClass(active),
        touch && "select-none"
      )}
    >
      <button
        type="button"
        aria-pressed={active}
        title={displayFilePath(path)}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-1.5 px-2.5 text-left",
          touch && TAB_TOUCH_SELECT_CLASS
        )}
        onClick={onSelect}
        onDoubleClick={() => {
          if (preview) onPin?.()
        }}
      >
        <ProjectFileTypeIcon path={path} />
        <span
          className={cn("block min-w-0 truncate", preview && "pr-0.5 italic")}
        >
          {path.split("/").findLast(Boolean) ?? path}
        </span>
      </button>
      {touch && !active ? (
        dirty ? (
          <span
            role="img"
            aria-label="Unsaved changes"
            className="mr-2 -ml-1 size-2 shrink-0 rounded-full bg-foreground/70"
          />
        ) : null
      ) : (
        <button
          type="button"
          aria-label={
            dirty ? `Close ${path} (unsaved changes)` : `Close ${path}`
          }
          className={cn(
            TAB_CLOSE_BUTTON_CLASS,
            dirty && "opacity-100",
            touch && TAB_TOUCH_CLOSE_CLASS
          )}
          onClick={onClose}
        >
          {dirty && !touch ? (
            <>
              <span className="size-2 rounded-full bg-foreground/70 group-hover/file-tab:hidden" />
              <XIcon className="hidden size-3 group-hover/file-tab:block" />
            </>
          ) : (
            <XIcon className="size-3" />
          )}
        </button>
      )}
    </div>
  )
}

export function DocumentTab({
  active,
  document,
  icon,
  onClose,
  onSelect,
  touch = false,
  ...rootProps
}: DocumentTabProps & { document: SidebarDocument; icon: React.ReactNode }) {
  const revealRef = useRevealTabInRow(active, touch)
  return (
    <div
      {...rootProps}
      {...closeOnMiddleClick(onClose, rootProps)}
      ref={revealRef as React.Ref<HTMLDivElement>}
      className={cn(
        "group/tab inline-flex h-8 shrink-0 items-center rounded-md border border-transparent text-sm font-medium transition-colors select-none",
        tabStateClass(active)
      )}
    >
      <button
        type="button"
        aria-pressed={active}
        title={document.title}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-1.5 px-2.5 text-left",
          touch && TAB_TOUCH_SELECT_CLASS
        )}
        onClick={onSelect}
      >
        {icon}
        <span className="block min-w-0 truncate">{document.title}</span>
      </button>
      {touch && !active ? null : (
        <button
          type="button"
          aria-label={`Close ${document.title}`}
          className={cn(TAB_CLOSE_BUTTON_CLASS, touch && TAB_TOUCH_CLOSE_CLASS)}
          onClick={onClose}
        >
          <XIcon className="size-3" />
        </button>
      )}
    </div>
  )
}

export function TabSeparator() {
  return (
    <span className="mx-1 shrink-0 text-xs text-border" aria-hidden="true">
      |
    </span>
  )
}

const ADD_TAB_BUTTON_CLASS =
  "inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-transparent text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"

const ADD_TAB_BUTTON_TOUCH_CLASS =
  "sticky right-0 w-10 rounded-none bg-background shadow-[-8px_0_8px_-2px_var(--background)] before:absolute before:inset-x-0 before:-inset-y-2.5"

export type AddableTab = {
  item: SidebarTabItem
  icon: React.ReactNode
  label: string
  keywords?: Array<string>
}

export function AddTabButton({
  onAdd,
  onOpenFileDialog,
  tabs,
  touch = false,
}: {
  onAdd: (item: SidebarTabItem) => void
  onOpenFileDialog: () => void
  tabs: ReadonlyArray<AddableTab>
  touch?: boolean
}) {
  const className = cn(
    ADD_TAB_BUTTON_CLASS,
    touch && ADD_TAB_BUTTON_TOUCH_CLASS
  )
  if (tabs.length === 0)
    return (
      <TitleTooltip title="Open a file">
        <button
          type="button"
          aria-label="Open a file"
          className={className}
          onClick={onOpenFileDialog}
        >
          <PlusIcon className="size-4" />
        </button>
      </TitleTooltip>
    )
  return (
    <DropdownMenu>
      <TitleTooltip title="Add a tab">
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              aria-label="Add a tab"
              className={className}
            />
          }
        >
          <PlusIcon className="size-4" />
        </DropdownMenuTrigger>
      </TitleTooltip>
      <DropdownMenuContent align="end" className="w-44">
        {tabs.map((tab) => (
          <DropdownMenuItem key={tab.item} onClick={() => onAdd(tab.item)}>
            {tab.icon}
            {tab.label}
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem onClick={onOpenFileDialog}>
          <FileIcon />
          Open File…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
