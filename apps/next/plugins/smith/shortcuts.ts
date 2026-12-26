import { type FacetSelf } from "@earendil-works/pi-roam/v1"
import {
  CallSplitIcon,
  type Command,
  command,
  FolderOpenIcon,
  HistoryIcon,
  TerminalIcon,
  useCommand,
} from "@earendil-works/pi-roam/v1/web"
import { FilesPane } from "@earendil-works/pi-roam/v1/web/files"
import { TerminalsPane } from "@earendil-works/pi-roam/v1/web/terminals"
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript"
import { ChangesPaneToken } from "@earendil-works/pi-roam/v1/web/vcs"
import { showHistory } from "./history/shown.ts"
import { smith } from "./plugin.ts"

// Use Roam's key dispatcher, so users can remap the Smith defaults and a
// terminal keeps its own control keys. The client OS needn't be the server OS.
export function smithKeys(key: string) {
  return [
    { platform: "mac", key: `ctrl+${key}` },
    { platform: "other", key: `alt+${key}` },
  ] as const
}
const labels = smith.messages(
  {
    en: {
      files: "Open file explorer",
      changes: "Review changes",
      history: "Show Git history",
      terminal: "Show terminals",
    },
  },
  "panes"
)
function shortcut(
  id: "files" | "changes" | "history" | "terminal",
  key: string,
  icon: Command["icon"]
) {
  return {
    icon,
    id: smith.id(`open-${id}`),
    title: labels.message(id),
    keys: smithKeys(key),
  }
}
const files = shortcut("files", "shift+f", FolderOpenIcon)
const changes = shortcut("changes", "shift+g", CallSplitIcon)
const history = shortcut("history", "shift+h", HistoryIcon)
const terminal = shortcut("terminal", "j", TerminalIcon)
export function registerShortcuts(self: FacetSelf) {
  for (const binding of [files, changes, history, terminal])
    command(self, binding)
  return labels.translations
}
export function usePaneShortcuts() {
  const side = useSessionSide()
  useCommand(files, side && (() => side.open(FilesPane)))
  useCommand(changes, side && (() => side.open(ChangesPaneToken)))
  useCommand(
    history,
    side &&
      (() => {
        showHistory()
        side.open(ChangesPaneToken)
      })
  )
  useCommand(terminal, side && (() => side.open(TerminalsPane)))
}
