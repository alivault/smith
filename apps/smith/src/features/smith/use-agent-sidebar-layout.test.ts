// @vitest-environment jsdom
import { act, createElement } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, expect, test, vi } from "vite-plus/test"

import { GIT_CHANGES_TAB, GIT_HISTORY_TAB } from "./plugins/git-tabs"
import { installSmithWebPlugin } from "./plugins/registry"
import {
  arriveTab,
  closeTabs,
  expandPane,
  layoutPanes,
  openTab,
  shownPanes,
  showConversationAlone,
  splitWithTab,
  type SidebarLayout,
} from "./right-sidebar-layout"
import {
  changeLayout,
  createDesktopSidebarState,
  showPanes,
  toggleTerminalTab,
} from "./right-sidebar-layout-state"
import { PROJECT_TAB } from "./plugins/project-tab"
import { NO_SHOWN_PROJECT, type ShownProject } from "./shown-project"
import { createSmithStore } from "./tanstack-store-utils"
import { updateShellLayout } from "@/hooks/use-shell-layout"
import { useAgentSidebarLayout } from "./use-agent-sidebar-layout"

vi.hoisted(() => {
  window.matchMedia = () =>
    ({ matches: false, addEventListener: () => {} }) as never
})

installSmithWebPlugin({
  id: "project",
  contribute: (contributions) =>
    contributions.rightSidebarTab({
      id: PROJECT_TAB,
      title: "Project",
      icon: null,
      leading: true,
      onDemand: true,
      forProject: true,
      Component: () => null,
    }),
})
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
const shown = (layout: SidebarLayout) =>
  shownPanes(layout, true).map((pane) => pane.shown)

function mount() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  const root = createRoot(document.createElement("div"))
  const store = createSmithStore(createDesktopSidebarState())
  const continuedAgentRef = { current: undefined as string | undefined }
  let quietly: (change: () => void) => void = () => {}
  type Props = {
    agentId?: string
    cwd?: string
    isMobile?: boolean
    viewerContextId?: string
    shownProject?: Partial<ShownProject>
  }
  function Sidebar({
    agentId,
    cwd = folder,
    isMobile = false,
    viewerContextId = "",
    shownProject = {},
  }: Props) {
    quietly = useAgentSidebarLayout({
      machineId: "local",
      agentId,
      continuedAgentRef,
      cwd,
      isMobile,
      isSameProject: (left, right) =>
        Boolean(left && right) && left![0] === right![0],
      shownProject: { ...NO_SHOWN_PROJECT, ...shownProject },
      viewerContextId,
      sidebarStore: store,
    })
    return null
  }
  return {
    store,
    continuedAgentRef,
    quietly: (change: () => void) => quietly(change),
    visit: (props: Props) =>
      act(async () => root.render(createElement(Sidebar, props))),
    tabs: () =>
      layoutPanes(store.state.layout.root)
        .slice(1)
        .map((pane) => pane.tabs.join(" ").replaceAll("plugin:git:", "")),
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
  changeLayout(first.store, (layout) =>
    splitWithTab(
      openTab(layout, GIT_HISTORY_TAB),
      GIT_HISTORY_TAB,
      "p1",
      "bottom",
      { width: 1600, height: 800 }
    )
  )
  changeLayout(first.store, (layout) => openTab(layout, "file:a.png"))
  await first.visit({ agentId: "b", cwd: "" })
  expect(first.tabs()).toEqual(["changes", "history"])
  await first.visit({ agentId: "b" })
  changeLayout(first.store, (layout) => closeTabs(layout, [GIT_HISTORY_TAB]))
  changeLayout(first.store, showConversationAlone)
  await first.visit({ agentId: "a", cwd: "" })
  await first.visit({ agentId: "a" })
  expect(first.tabs()).toEqual(["changes", "history file:a.png"])
  expect(shown(first.store.state.layout)).toHaveLength(3)
  first.unmount()

  const next = mount()
  await next.visit({ agentId: "b" })
  expect(next.tabs()).toEqual(["changes"])
  expect(shown(next.store.state.layout)).toEqual(["conversation"])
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
  changeLayout(page.store, (layout) => openTab(layout, "files"))
  await page.visit({ agentId: "a", isMobile: true })
  await page.visit({ agentId: "a" })
  expect(page.tabs()).toEqual(["changes files"])
  expect(shown(page.store.state.layout)).toEqual(["conversation", "files"])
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

test("another agent shows its conversation; a reload shows what was there", async () => {
  const page = mount()
  await page.visit({ agentId: "a" })
  changeLayout(page.store, (layout) =>
    expandPane(openTab(layout, "files"), "p1")
  )
  expect(shown(page.store.state.layout)).toEqual(["files"])
  await page.visit({ agentId: "a", isMobile: true })
  await page.visit({ agentId: "a" })
  expect(shown(page.store.state.layout)).toEqual(["files"])
  const again = mount()
  await again.visit({ agentId: "a" })
  expect(shown(again.store.state.layout)).toEqual(["files"])
  again.unmount()
  await page.visit({ agentId: "b" })
  expect(shown(page.store.state.layout)).toEqual(["conversation", "files"])
  await page.visit({ agentId: "a" })
  expect(shown(page.store.state.layout)).toEqual(["conversation", "files"])
  page.unmount()
})

test("the terminal shortcut hides only what it showed", () => {
  const store = createSmithStore(createDesktopSidebarState())
  const show = () => shown(store.state.layout)
  updateShellLayout({ rightOpen: true, viewportWidth: 1600 })
  toggleTerminalTab(store)
  expect(show()).toEqual(["conversation", "terminal"])
  expect(store.state.terminalFocusRequested).toBe(true)
  toggleTerminalTab(store)
  expect(show()).toEqual(["conversation"])
  changeLayout(store, (layout) => openTab(layout, GIT_CHANGES_TAB))
  changeLayout(store, showConversationAlone)
  const all = ["conversation", "terminal", GIT_CHANGES_TAB]
  toggleTerminalTab(store)
  expect(show()).toEqual(all)
  toggleTerminalTab(store)
  expect(show()).toEqual(["conversation"])
  showPanes(store, (layout) => openTab(layout, GIT_CHANGES_TAB))
  expect(show()).toEqual(all)
  toggleTerminalTab(store)
  expect(show()).toEqual(["conversation", GIT_CHANGES_TAB])
  toggleTerminalTab(store)
  expect(show()).toEqual(all)
})

const inProject = (agentId: string, isMain = false) => ({
  agentId,
  shownProject: { project: folder, isMain },
})

test("the Project tab is open beside the first agent of a new user", async () => {
  const page = mount()
  await page.visit(inProject("s-other"))
  expect(shown(page.store.state.layout)).toEqual(["conversation", PROJECT_TAB])
  await page.visit({ agentId: "x-free" })
  expect(shown(page.store.state.layout)).toEqual(["conversation"])
  page.unmount()
})

test("the Project tab comes once for the main agent, then stays closed", async () => {
  const page = mount()
  await page.visit({ agentId: "x-free" })
  changeLayout(page.store, (layout) => openTab(layout, "file:a.ts"))
  changeLayout(page.store, showConversationAlone)
  await page.visit(inProject("s-other"))
  expect(shown(page.store.state.layout)).toEqual(["conversation"])
  await page.visit(inProject("s-main", true))
  expect(shown(page.store.state.layout)).toEqual(["conversation", PROJECT_TAB])
  changeLayout(page.store, showConversationAlone)
  await page.visit(inProject("s-other"))
  await page.visit(inProject("s-main", true))
  expect(shown(page.store.state.layout)).toEqual(["conversation"])
  page.unmount()
})

test("an open Project tab stays beside the next agent of the project", async () => {
  const page = mount()
  await page.visit({ agentId: "s-other" })
  changeLayout(page.store, (layout) => openTab(layout, "file:a.ts"))
  await page.visit(inProject("s-main", true))
  await page.visit(inProject("s-other"))
  expect(shown(page.store.state.layout)).toEqual(["conversation", PROJECT_TAB])
  page.unmount()
})

test("the start view shows the Project tab only when there are agents", async () => {
  const page = mount()
  const start = { project: folder, isStart: true }
  await page.visit({ shownProject: start })
  expect(shown(page.store.state.layout)).toEqual(["conversation"])
  await page.visit({ shownProject: { ...start, hasAgents: true } })
  expect(shown(page.store.state.layout)).toEqual(["conversation", PROJECT_TAB])
  page.unmount()
})
