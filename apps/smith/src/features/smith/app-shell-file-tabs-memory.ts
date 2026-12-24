/**
 * Each desktop agent has its own file tabs, including its unpinned preview.
 * Otherwise opening a file replaces the selected tab of another agent in
 * the same folder. Drafts and mobile still use the folder's tabs. The
 * open state and selected tab are restored separately
 * (use-right-sidebar-agent-state.ts).
 *
 * The folder that the file tree shows and its Back and Forward history
 * are saved with the tabs. When a file opens that is not in the tree's
 * folder, the tree moves to the file's folder.
 *
 * The folder and desktop snapshots have separate storage limits.
 */
import * as React from "react"

import type { AppShellRightSidebarState } from "@/features/smith/app-shell-right-sidebar-state"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import { AGENT_LIMIT } from "./right-sidebar-agent-state"
import {
  setStoreState,
  type SmithStore,
} from "@/features/smith/tanstack-store-utils"
import {
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
} from "@/lib/smith/storage"
import { cleanFileTreeHistory, followFile } from "@/lib/smith/file-tree-nav"

const PROJECT_LIMIT = 30

const runChange = (change: () => void) => change()

export type FileTabsSnapshot = Pick<
  AppShellRightSidebarState,
  | "fileTabs"
  | "fileActivePath"
  | "filePreviewPath"
  | "fileTreeCollapsed"
  | "fileTreeHistory"
>

/**
 * As stored: `fileTreeShown` replaces `fileTreeCollapsed`, which older
 * versions saved as false when the tree opened by itself with a file.
 */
type StoredSnapshot = Omit<FileTabsSnapshot, "fileTreeCollapsed"> & {
  fileTreeShown?: boolean
  at: number
}

type StoredFileTabs = Record<string, StoredSnapshot>

const EMPTY_FILE_TABS: FileTabsSnapshot = {
  fileTabs: [],
  fileActivePath: "",
  filePreviewPath: "",
  fileTreeCollapsed: true,
  fileTreeHistory: null,
}

function fileTabsKey(machineId: string, agentId?: string) {
  return agentId
    ? `smith-agent-file-tabs:${machineId}`
    : `smith-file-tabs:${machineId}`
}

function readStored(machineId: string, agentId?: string): StoredFileTabs {
  try {
    const value = JSON.parse(
      safeLocalStorageGetItem(fileTabsKey(machineId, agentId)) ?? "{}"
    ) as unknown
    return value && typeof value === "object" ? (value as StoredFileTabs) : {}
  } catch {
    return {}
  }
}

function cleanSnapshot(value: unknown): FileTabsSnapshot {
  if (!value || typeof value !== "object") return EMPTY_FILE_TABS
  const entry = value as Partial<StoredSnapshot>
  const fileTabs = Array.isArray(entry.fileTabs)
    ? entry.fileTabs.filter(
        (path): path is string => typeof path === "string" && path !== ""
      )
    : []
  const filePreviewPath =
    typeof entry.filePreviewPath === "string" ? entry.filePreviewPath : ""
  const visible = filePreviewPath ? [...fileTabs, filePreviewPath] : fileTabs
  const active =
    typeof entry.fileActivePath === "string" ? entry.fileActivePath : ""
  return {
    fileTabs,
    filePreviewPath,
    fileActivePath: visible.includes(active) ? active : (visible[0] ?? ""),
    // Hidden unless the user showed it.
    fileTreeCollapsed: entry.fileTreeShown !== true,
    fileTreeHistory: cleanFileTreeHistory(entry.fileTreeHistory),
  }
}

/** Start with the folder's tabs for existing installations and new drafts. */
export function readFileTabs(machineId: string, cwd: string, agentId?: string) {
  const own = agentId
    ? readStored(machineId, agentId)[JSON.stringify([agentId, cwd])]
    : undefined
  return cleanSnapshot(own ?? readStored(machineId)[cwd])
}

/** Save the file tabs of a folder. Keeps the newest folders. */
export function saveFileTabs(
  machineId: string,
  cwd: string,
  snapshot: FileTabsSnapshot,
  agentId?: string
) {
  const stored = readStored(machineId, agentId)
  const key = agentId ? JSON.stringify([agentId, cwd]) : cwd
  const empty =
    snapshot.fileTabs.length === 0 &&
    !snapshot.filePreviewPath &&
    snapshot.fileTreeCollapsed &&
    !snapshot.fileTreeHistory
  // An empty desktop snapshot means the user closed even the inherited tabs.
  if (empty && !agentId) delete stored[key]
  else {
    const { fileTreeCollapsed, ...rest } = snapshot
    stored[key] = {
      ...rest,
      ...(fileTreeCollapsed ? {} : { fileTreeShown: true }),
      at: Date.now(),
    }
  }
  const kept = Object.entries(stored)
    .sort(([, left], [, right]) => (right.at ?? 0) - (left.at ?? 0))
    .slice(0, agentId ? AGENT_LIMIT : PROJECT_LIMIT)
  safeLocalStorageSetItem(
    fileTabsKey(machineId, agentId),
    JSON.stringify(Object.fromEntries(kept))
  )
}

function pickFileTabs(state: AppShellRightSidebarState): FileTabsSnapshot {
  return {
    fileTabs: state.fileTabs,
    fileActivePath: state.fileActivePath,
    filePreviewPath: state.filePreviewPath,
    fileTreeCollapsed: state.fileTreeCollapsed,
    fileTreeHistory: state.fileTreeHistory,
  }
}

/** The snapshot without the paths in `missing`. */
export function withoutFiles(
  snapshot: FileTabsSnapshot,
  missing: Set<string>
): FileTabsSnapshot {
  if (missing.size === 0) return snapshot
  return cleanSnapshot({
    ...snapshot,
    fileTabs: snapshot.fileTabs.filter((path) => !missing.has(path)),
    filePreviewPath: missing.has(snapshot.filePreviewPath)
      ? ""
      : snapshot.filePreviewPath,
  })
}

/**
 * The paths of the tabs, for the exists check: paths from the folder, and
 * absolute paths of files outside it.
 */
function tabPaths(snapshot: FileTabsSnapshot) {
  return [...new Set([...snapshot.fileTabs, snapshot.filePreviewPath])].filter(
    Boolean
  )
}

/**
 * Keep the file tabs of the right sidebar for each folder: save them as
 * they change, and show the saved tabs of a folder when `cwd` changes.
 * Tabs of files that are gone close, after one check on the server.
 */
export function useRememberedFileTabs({
  store,
  machineId,
  viewerContextId,
  cwd,
  agentId,
  restore = runChange,
}: {
  store: SmithStore<AppShellRightSidebarState>
  machineId: string
  viewerContextId: string
  cwd: string
  agentId?: string
  /**
   * Runs the changes of a restore. They are not choices of the user: the
   * agent's shown tab shows again after them.
   */
  restore?: (change: () => void) => void
}) {
  // Detach the previous writer before the new agent's layout effects run.
  React.useLayoutEffect(() => {
    if (!cwd) return
    const restored = readFileTabs(machineId, cwd, agentId)
    restore(() => setStoreState(store, (state) => ({ ...state, ...restored })))
    let lastSaved = ""
    let followed = store.state.fileActivePath
    const save = () => {
      const active = store.state.fileActivePath
      if (followed !== active) {
        followed = active
        const history = followFile(store.state.fileTreeHistory, cwd, active)
        if (history !== store.state.fileTreeHistory)
          setStoreState(store, (state) => ({
            ...state,
            fileTreeHistory: history,
          }))
      }
      const snapshot = pickFileTabs(store.state)
      const text = JSON.stringify(snapshot)
      if (text === lastSaved) return
      lastSaved = text
      saveFileTabs(machineId, cwd, snapshot, agentId)
    }
    if (agentId) save()
    const subscription = store.subscribe(save)
    return () => subscription.unsubscribe()
  }, [agentId, cwd, machineId, restore, store])

  React.useLayoutEffect(() => {
    if (!cwd) {
      restore(() =>
        setStoreState(store, (state) => ({ ...state, ...EMPTY_FILE_TABS }))
      )
      return
    }
    const paths = tabPaths(pickFileTabs(store.state))
    if (paths.length === 0 || !viewerContextId) return
    let cancelled = false
    void fetchJson<{ files: Record<string, string | null> }>(
      buildRequestUrl("/api/files/exists", {
        machineId,
        contextId: viewerContextId,
      }),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cwd, paths: paths.slice(0, 200) }),
      }
    )
      .then((response) => {
        if (cancelled) return
        const missing = new Set(
          paths.slice(0, 200).filter((path) => !response.files[path])
        )
        if (missing.size === 0) return
        restore(() =>
          setStoreState(store, (state) => ({
            ...state,
            ...withoutFiles(pickFileTabs(state), missing),
          }))
        )
      })
      .catch(() => {
        // An offline machine keeps the tabs; the viewer shows the error.
      })
    return () => {
      cancelled = true
    }
  }, [agentId, cwd, machineId, restore, store, viewerContextId])
}
