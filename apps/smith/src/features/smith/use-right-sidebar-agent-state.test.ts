// @vitest-environment jsdom
import { act, createElement } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, test, vi } from "vite-plus/test"
import { createSmithStore, setStoreField } from "./tanstack-store-utils"
import {
  createInitialRightSidebarState,
  openRightSidebarFile,
  setRightSidebarActiveTab,
  closeAllRightSidebarFiles,
} from "./app-shell-right-sidebar-state"
import { useRightSidebarAgentState } from "./use-right-sidebar-agent-state"
import {
  useRememberedFileTabs,
  saveFileTabs,
  readFileTabs,
} from "./app-shell-file-tabs-memory"

const machineId = "local"
const folder = "/project"
function mount() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const root = createRoot(document.createElement("div"))
  const appUiStore = createSmithStore({ gitPanelOpen: false })
  const store = createSmithStore(createInitialRightSidebarState())
  function Sidebar({ agentId, cwd }: { agentId: string; cwd: string }) {
    const restore = useRightSidebarAgentState({
      machineId,
      agentId,
      isMobile: false,
      appUiStore,
      rightSidebarStore: store,
    })
    useRememberedFileTabs({
      store,
      machineId,
      agentId,
      viewerContextId: "",
      cwd,
      restore,
    })
    return null
  }
  return {
    store,
    appUiStore,
    visit: (agentId: string, cwd = folder) =>
      act(() => root.render(createElement(Sidebar, { agentId, cwd }))),
    unmount: () => act(() => root.unmount()),
  }
}
afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

test("desktop selection survives switches, delayed folder load and remount", () => {
  const first = mount()
  first.visit("a")
  setStoreField(first.appUiStore, "gitPanelOpen", true)
  setRightSidebarActiveTab(first.store, "history")
  first.visit("b")
  expect(first.store.state.activeTab).toBe("history")
  first.visit("a")
  openRightSidebarFile(first.store, "alpha.png")
  first.visit("b", "")
  first.visit("b")
  expect(first.store.state.activeTab).toBe("history")
  openRightSidebarFile(first.store, "beta.png")
  setStoreField(first.appUiStore, "gitPanelOpen", false)
  first.visit("a")
  expect(first.store.state).toMatchObject({
    activeTab: "files",
    fileActivePath: "alpha.png",
    filePreviewPath: "alpha.png",
  })
  expect(first.appUiStore.state.gitPanelOpen).toBe(true)
  first.unmount()
  const next = mount()
  next.visit("b")
  expect(next.store.state).toMatchObject({
    activeTab: "files",
    fileActivePath: "beta.png",
    filePreviewPath: "beta.png",
  })
  expect(next.appUiStore.state.gitPanelOpen).toBe(false)
  next.visit("a")
  expect(next.store.state.fileActivePath).toBe("alpha.png")
  next.unmount()
})

test("closing inherited tabs in one desktop agent leaves other agents and mobile alone", () => {
  saveFileTabs(machineId, folder, {
    ...readFileTabs(machineId, folder),
    fileTabs: ["legacy.ts"],
    fileActivePath: "legacy.ts",
  })
  const sidebar = mount()
  sidebar.visit("a")
  expect(sidebar.store.state.fileTabs).toEqual(["legacy.ts"])
  closeAllRightSidebarFiles(sidebar.store)
  sidebar.visit("b")
  expect(sidebar.store.state.fileTabs).toEqual(["legacy.ts"])
  sidebar.visit("a")
  expect(sidebar.store.state.fileTabs).toEqual([])
  sidebar.unmount()
  expect(readFileTabs(machineId, folder).fileTabs).toEqual(["legacy.ts"])
})
