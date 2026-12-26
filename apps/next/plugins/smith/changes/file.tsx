import { lastName } from "@earendil-works/pi-roam/v1"
import type { ChangedFile } from "@earendil-works/pi-roam/v1/vcs"
import {
  componentOf,
  ContextMenu,
  plugin,
} from "@earendil-works/pi-roam/v1/web"
import { createContext, use } from "react"
import { Counts, Letter, Path } from "../history/commit.tsx"
import {
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
  ExternalLinkIcon,
  MessageSquareIcon,
  Undo2Icon,
  UnfoldVerticalIcon,
} from "../ui/icons.ts"
import { FileIcon } from "../ui/file-icon.tsx"
import { ToolButton } from "../ui/toolbar.tsx"
import { cn } from "../ui/utils.ts"
import styles from "./changes.module.css"

type Props = {
  file: ChangedFile
  open: boolean
  viewed: boolean
  stale: boolean
  comments: number
  whole: boolean | undefined
  onOpen: (open: boolean) => void
  onViewed: (viewed: boolean) => void
  onWhole: (whole: boolean) => void
  openFile: () => void
}
// From lib/changes-patch.mjs, above each of Roam's diffs in the pane.
const Token = plugin("alivault.smith").component<Props>("changed-file")

export const Files = createContext<{
  /** None: these changes are committed. */
  discard: ((path: string) => void) | undefined
  /** Opens or closes every file. */
  all: (open: boolean) => void
}>({ discard: undefined, all: () => {} })

const kinds = {
  added: "added",
  copied: "added",
  modified: "changed",
  typechange: "changed",
  deleted: "deleted",
  renamed: "renamed",
} as const

function FileHead({
  file,
  open,
  viewed,
  stale,
  comments,
  whole,
  onOpen,
  onViewed,
  onWhole,
  openFile,
}: Props) {
  const { discard, all } = use(Files)
  const { path, previous, status, additions, deletions } = file
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        render={
          <div
            data-smith-ui=""
            className={styles.head}
            data-open={open || undefined}
            data-viewed={viewed || undefined}
          />
        }
      >
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={open}
          disabled={stale}
          onClick={(event) => (event.altKey ? all(!open) : onOpen(!open))}
        >
          <ChevronRightIcon aria-hidden="true" className={styles.chevron} />
          <Letter kind={kinds[status]} />
          <FileIcon name={lastName(path)} />
          <Path file={{ path, ...(previous ? { from: previous } : {}) }} />
          {comments > 0 && (
            <span className="inline-flex shrink-0 items-center gap-1 text-xs text-warning tabular-nums">
              <MessageSquareIcon aria-hidden="true" className="size-3" />
              {comments}
            </span>
          )}
          <Counts added={additions} removed={deletions} />
        </button>
        {(open || viewed) && (
          <span className={styles.tools}>
            {open && whole !== undefined && (
              <ToolButton
                label={whole ? "Show only the changes" : "Show the whole file"}
                aria-pressed={whole}
                disabled={stale}
                className={styles.tool}
                onClick={() => onWhole(!whole)}
              >
                <UnfoldVerticalIcon />
              </ToolButton>
            )}
            {open && status !== "deleted" && (
              <ToolButton
                label="Open file"
                disabled={stale}
                className={styles.tool}
                onClick={openFile}
              >
                <ExternalLinkIcon />
              </ToolButton>
            )}
            <ToolButton
              label={viewed ? "Viewed" : "Mark as viewed"}
              aria-pressed={viewed}
              disabled={stale}
              className={cn(styles.tool, viewed && "text-success")}
              onClick={() => onViewed(!viewed)}
            >
              <CheckIcon />
            </ToolButton>
          </span>
        )}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner>
          <ContextMenu.Popup data-smith-ui="" className="min-w-48">
            {status !== "deleted" && (
              <ContextMenu.Item icon={<ExternalLinkIcon />} onClick={openFile}>
                Open file
              </ContextMenu.Item>
            )}
            <ContextMenu.Item
              icon={<CopyIcon />}
              onClick={() =>
                void navigator.clipboard?.writeText(path).catch(() => undefined)
              }
            >
              Copy path
            </ContextMenu.Item>
            <ContextMenu.Item
              icon={<CheckIcon />}
              onClick={() => onViewed(!viewed)}
            >
              {viewed ? "Mark as not viewed" : "Mark as viewed"}
            </ContextMenu.Item>
            {discard && (
              <>
                <ContextMenu.Separator />
                <ContextMenu.Item
                  icon={<Undo2Icon />}
                  onClick={() => discard(path)}
                >
                  Discard changes…
                </ContextMenu.Item>
              </>
            )}
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
export const fileHead = componentOf(Token, FileHead)
