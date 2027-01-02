import * as React from "react"

import {
  rememberLastTab,
  type PhoneSidebarState,
} from "@/features/smith/phone-sidebar-state"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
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

type FileTabsSnapshot = Pick<
  PhoneSidebarState,
  "fileTabs" | "fileActivePath" | "filePreviewPath" | "fileTreeHistory"
>

type StoredSnapshot = FileTabsSnapshot & { at: number }

type StoredFileTabs = Record<string, StoredSnapshot>

const EMPTY_FILE_TABS: FileTabsSnapshot = {
  fileTabs: [],
  fileActivePath: "",
  filePreviewPath: "",
  fileTreeHistory: null,
}

function fileTabsKey(machineId: string) {
  return `smith-file-tabs:${machineId}`
}

function readStored(machineId: string): StoredFileTabs {
  try {
    const value = JSON.parse(
      safeLocalStorageGetItem(fileTabsKey(machineId)) ?? "{}"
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
    fileTreeHistory: cleanFileTreeHistory(entry.fileTreeHistory),
  }
}

function readFileTabs(machineId: string, cwd: string) {
  return cleanSnapshot(readStored(machineId)[cwd])
}

function saveFileTabs(
  machineId: string,
  cwd: string,
  snapshot: FileTabsSnapshot
) {
  const stored = readStored(machineId)
  if (
    snapshot.fileTabs.length === 0 &&
    !snapshot.filePreviewPath &&
    !snapshot.fileTreeHistory
  )
    delete stored[cwd]
  else stored[cwd] = { ...snapshot, at: Date.now() }
  const kept = Object.entries(stored)
    .sort(([, left], [, right]) => (right.at ?? 0) - (left.at ?? 0))
    .slice(0, PROJECT_LIMIT)
  safeLocalStorageSetItem(
    fileTabsKey(machineId),
    JSON.stringify(Object.fromEntries(kept))
  )
}

function pickFileTabs(state: PhoneSidebarState): FileTabsSnapshot {
  return {
    fileTabs: state.fileTabs,
    fileActivePath: state.fileActivePath,
    filePreviewPath: state.filePreviewPath,
    fileTreeHistory: state.fileTreeHistory,
  }
}

function withoutFiles(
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

function tabPaths(snapshot: FileTabsSnapshot) {
  return [...new Set([...snapshot.fileTabs, snapshot.filePreviewPath])].filter(
    Boolean
  )
}

export function useRememberedPhoneSidebar({
  store,
  machineId,
  viewerContextId,
  cwd,
  enabled,
}: {
  store: SmithStore<PhoneSidebarState>
  machineId: string
  viewerContextId: string
  cwd: string
  enabled: boolean
}) {
  React.useLayoutEffect(() => {
    if (!enabled) return
    const subscription = store.subscribe(rememberLastTab)
    return () => subscription.unsubscribe()
  }, [enabled, store])

  React.useLayoutEffect(() => {
    if (!enabled) return
    if (!cwd) {
      setStoreState(store, (state) => ({ ...state, ...EMPTY_FILE_TABS }))
      return
    }
    const restored = readFileTabs(machineId, cwd)
    setStoreState(store, (state) => ({ ...state, ...restored }))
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
      saveFileTabs(machineId, cwd, snapshot)
    }
    const subscription = store.subscribe(save)
    return () => subscription.unsubscribe()
  }, [cwd, enabled, machineId, store])

  React.useLayoutEffect(() => {
    if (!enabled || !cwd || !viewerContextId) return
    const paths = tabPaths(pickFileTabs(store.state))
    if (paths.length === 0) return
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
        setStoreState(store, (state) => ({
          ...state,
          ...withoutFiles(pickFileTabs(state), missing),
        }))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [cwd, enabled, machineId, store, viewerContextId])
}
