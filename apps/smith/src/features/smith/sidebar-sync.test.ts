import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test"

import { LOCAL_MACHINE_ID } from "@/lib/smith/machine"
import { SIDEBAR_PROJECTS_STORAGE_KEY } from "@/lib/smith/storage"

const SERVER_PROJECTS = ["/one", "/two", "/three"]

type Body = {
  projects?: Array<string>
  base?: { projects?: Array<string> }
}

/**
 * A fake server with the sidebar state routes. With `base`, it applies only
 * the added and removed entries, like the real server; without, it replaces
 * the list.
 */
function installFakeServer() {
  const state = {
    projects: [...SERVER_PROJECTS],
    pinnedAgentKeys: [] as Array<string>,
    collapsedProjects: {},
    revision: 3,
    initialized: true,
  }
  const posts: Array<{ path: string; body: Body }> = []
  let releaseMerge: () => void = () => undefined
  const mergeHeld = new Promise<void>((resolve) => {
    releaseMerge = resolve
  })
  let mergeStarted: () => void = () => undefined
  const mergeRequested = new Promise<void>((resolve) => {
    mergeStarted = resolve
  })
  const answer = () =>
    new Response(JSON.stringify({ ok: true, ...state }), { status: 200 })
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = new URL(input)
    if (!init?.method || init.method === "GET") return answer()
    const body = JSON.parse(init.body as string) as Body
    posts.push({ path: url.pathname, body })
    if (url.pathname.endsWith("/merge")) {
      mergeStarted()
      await mergeHeld
      const extra = (body.projects ?? []).filter(
        (path) => !state.projects.includes(path)
      )
      state.projects = [...state.projects, ...extra]
    } else if (body.projects) {
      const base = body.base?.projects
      if (base) {
        const next = body.projects
        state.projects = [
          ...state.projects.filter(
            (path) => !base.includes(path) || next.includes(path)
          ),
          ...next.filter(
            (path) => !base.includes(path) && !state.projects.includes(path)
          ),
        ]
      } else {
        state.projects = body.projects
      }
    }
    state.revision += 1
    return answer()
  })
  return { state, posts, releaseMerge, mergeRequested }
}

function installFakeWindow() {
  const items = new Map<string, string>()
  const target = new EventTarget()
  Object.assign(globalThis, {
    window: {
      location: { origin: "http://smith.test" },
      localStorage: {
        getItem: (key: string) => items.get(key) ?? null,
        setItem: (key: string, value: string) => void items.set(key, value),
        removeItem: (key: string) => void items.delete(key),
      },
      addEventListener: target.addEventListener.bind(target),
      removeEventListener: target.removeEventListener.bind(target),
      dispatchEvent: target.dispatchEvent.bind(target),
    },
  })
  return items
}

let items: Map<string, string>

beforeEach(() => {
  vi.resetModules()
  items = installFakeWindow()
})

afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(globalThis, "window")
})

describe("sidebar sync", () => {
  test("a fresh browser that adds a project during its first sync keeps the server's projects", async () => {
    const server = installFakeServer()
    // Fresh modules for each test: the sync keeps one state per page.
    const { startSidebarSync } = await import("@/features/smith/sidebar-sync")
    const { machineLocalStorageSetItem } = await import("@/lib/smith/storage")
    startSidebarSync(LOCAL_MACHINE_ID, "context")
    await server.mergeRequested
    // The page opened an agent of /three: it adds the project of the agent
    // before the merge answered.
    machineLocalStorageSetItem(
      LOCAL_MACHINE_ID,
      SIDEBAR_PROJECTS_STORAGE_KEY,
      JSON.stringify(["/three"])
    )
    server.releaseMerge()

    await vi.waitFor(() => {
      expect(server.posts.map((post) => post.path)).toEqual([
        "/api/sidebar-state/merge",
        "/api/sidebar-state",
      ])
      expect(items.get(SIDEBAR_PROJECTS_STORAGE_KEY)).toBe(
        JSON.stringify(SERVER_PROJECTS)
      )
    })
    expect(server.state.projects).toEqual(SERVER_PROJECTS)
    // The page sent its change from what it merged (an empty list), not as
    // the whole list.
    expect(server.posts[1]?.body.base?.projects).toEqual([])
  })
})
