// @vitest-environment jsdom
import { act, createElement } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, test, vi } from "vite-plus/test"

import { GIT_CHANGES_TAB, GIT_HISTORY_TAB } from "./plugins/git-tabs"
import { installSmithWebPlugin } from "./plugins/registry"
import {
  arriveTab,
  closeTabs,
  layoutPanes,
  openTab,
  splitWithTab,
} from "./right-sidebar-layout"
import {
  changeLayout,
  createDesktopSidebarState,
  toggleTerminalTab,
} from "./right-sidebar-layout-state"
import { createSmithStore, setStoreField } from "./tanstack-store-utils"
import { useAgentSidebarLayout } from "./use-agent-sidebar-layout"

// Changes goes before Smith's own tools; the other plugins are not needed.
installSmithWebPlugin({
  id: "git",
  contribute: (contributions) =>
    contributions.rightSidebarTab({
      id: GIT_CHANGES_TAB,
      title: "Changes",
      icon: null,
      leading: true,
      Component: () => null,
    }),
})

const folder = "/project"

function mount() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const root = createRoot(document.createElement("div"))
  const appUiStore = createSmithStore({ gitPanelOpen: false })
  const store = createSmithStore(createDesktopSidebarState())
  const continuedAgentRef = { current: undefined as string | undefined }
  let quietly: (change: () => void) => void = () => {}
  type Props = {
    agentId?: string
    cwd?: string
    isMobile?: boolean
    viewerContextId?: string
  }
  function Sidebar({
    agentId,
    cwd = folder,
    isMobile = false,
    viewerContextId = "",
  }: Props) {
    quietly = useAgentSidebarLayout({
      machineId: "local",
      agentId,
      continuedAgentRef,
      cwd,
      isMobile,
      viewerContextId,
      appUiStore,
      sidebarStore: store,
    })
    return null
  }
  return {
    appUiStore,
    store,
    continuedAgentRef,
    quietly: (change: () => void) => quietly(change),
    visit: (props: Props) =>
      act(async () => root.render(createElement(Sidebar, props))),
    tabs: () =>
      layoutPanes(store.state.layout.root).map((pane) =>
        pane.tabs.join(" ").replaceAll("plugin:git:", "")
      ),
    unmount: () => act(() => root.unmount()),
  }
}

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

test("the layout survives agent switches, a delayed folder and a reload", async () => {
  const first = mount()
  await first.visit({ agentId: "a" })
  setStoreField(first.appUiStore, "gitPanelOpen", true)
  changeLayout(first.store, (layout) =>
    splitWithTab(
      openTab(layout, GIT_HISTORY_TAB),
      GIT_HISTORY_TAB,
      "p1",
      "right"
    )
  )
  changeLayout(first.store, (layout) => openTab(layout, "file:a.png"))
  await first.visit({ agentId: "b", cwd: "" })
  expect(first.tabs()).toEqual(["changes", "history"])
  await first.visit({ agentId: "b" })
  changeLayout(first.store, (layout) => closeTabs(layout, [GIT_HISTORY_TAB]))
  setStoreField(first.appUiStore, "gitPanelOpen", false)
  await first.visit({ agentId: "a", cwd: "" })
  await first.visit({ agentId: "a" })
  expect(first.tabs()).toEqual(["changes", "history file:a.png"])
  expect(first.appUiStore.state.gitPanelOpen).toBe(true)
  first.unmount()

  const next = mount()
  await next.visit({ agentId: "b" })
  expect(next.tabs()).toEqual(["changes"])
  expect(next.appUiStore.state.gitPanelOpen).toBe(false)
  await next.visit({ agentId: "a" })
  expect(next.tabs()).toEqual(["changes", "history file:a.png"])
  next.unmount()
})

test("the agent of a draft continues its files", async () => {
  const page = mount()
  await page.visit({})
  changeLayout(page.store, (layout) => openTab(layout, "file:a.ts"))
  page.continuedAgentRef.current = "new"
  await page.visit({ agentId: "new" })
  expect(page.tabs()).toEqual(["changes file:a.ts"])
  await page.visit({})
  expect(page.tabs()).toEqual(["changes"])
  await page.visit({ agentId: "other" })
  expect(page.tabs()).toEqual(["changes"])
  await page.visit({ agentId: "new" })
  expect(page.tabs()).toEqual(["changes file:a.ts"])
  page.unmount()
})

test("the phone layout does not change the desktop layout", async () => {
  const page = mount()
  await page.visit({ agentId: "a" })
  setStoreField(page.appUiStore, "gitPanelOpen", true)
  changeLayout(page.store, (layout) => openTab(layout, "files"))
  await page.visit({ agentId: "a", isMobile: true })
  setStoreField(page.appUiStore, "gitPanelOpen", false)
  await page.visit({ agentId: "a" })
  expect(page.tabs()).toEqual(["changes files"])
  expect(page.appUiStore.state.gitPanelOpen).toBe(true)
  page.unmount()
})

test("a quiet change stays with its agent; files that are gone close", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({ files: { "kept.ts": "/project/kept.ts", "gone.ts": null } })
  )
  const page = mount()
  await page.visit({ agentId: "a" })
  page.quietly(() =>
    changeLayout(page.store, (layout) => arriveTab(layout, "browser"))
  )
  for (const file of ["file:kept.ts", "file:gone.ts"] as const)
    changeLayout(page.store, (layout) => openTab(layout, file, { pin: true }))
  await page.visit({ agentId: "a", viewerContextId: "c" })
  await vi.waitFor(() =>
    expect(page.tabs()).toEqual(["changes browser file:kept.ts"])
  )
  await page.visit({ agentId: "b" })
  expect(page.tabs()).toEqual(["changes"])
  page.unmount()
})

test("the terminal shortcut: opens and closes the sidebar, or goes back", () => {
  const store = createSmithStore(createDesktopSidebarState())
  let open = false
  const press = () =>
    toggleTerminalTab(store, {
      sidebarShown: open,
      setSidebarOpen: (next) => {
        open = next
      },
    })
  const shown = () => layoutPanes(store.state.layout.root)[0].shown
  press()
  expect([open, shown()]).toEqual([true, "terminal"])
  expect(store.state.terminalFocusRequested).toBe(true)
  press()
  expect(open).toBe(false)
  // The sidebar was open: the pane goes back to its tab.
  open = true
  changeLayout(store, (layout) => openTab(layout, GIT_CHANGES_TAB))
  press()
  expect([open, shown()]).toEqual([true, "terminal"])
  press()
  expect([open, shown()]).toEqual([true, GIT_CHANGES_TAB])
})
