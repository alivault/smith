import * as React from "react"

import type { LetterKey } from "@tanstack/react-hotkeys"
import { FoldersIcon, InboxIcon, ServerIcon } from "lucide-react"

import { inboxLabel } from "@/features/smith/inbox-model"
import { useInboxCount } from "@/features/smith/inbox-state"
import { useMachinesAttention } from "@/features/smith/machines-page-state"
import { preloadableLazy } from "@/lib/preloadable-lazy"

/**
 * The pages of the window: full pages over all machines, to the right of the
 * left sidebar. The URL says which one shows (`?view=<id>`, next to `machine`
 * and `agent`).
 *
 * A page covers the app shell of the shown machine. The shell stays mounted
 * and live behind it, with its size, but it is invisible and inert (see
 * `routes/index.tsx`): it fills the sidebar, and its dialogs show above the
 * page. Its agent is then not on the screen, also for the server
 * (`use-app-shell-agent-sync.ts`).
 *
 * To add a page, add it to `WINDOW_PAGES`, and make its component from
 * `WindowPageFrame`. This list makes its row in the sidebar and its icon in the
 * strip (or its footer button), its shortcut and its command.
 */
export type WindowPage = {
  /** The value of `?view=`. */
  id: WindowPageId
  title: string
  icon: React.ComponentType<{ className?: string }>
  /**
   * A button in the footer of the open sidebar, and not a row at its top. In
   * the strip and on a phone, it is in the More menu.
   */
  inFooter?: boolean
  /** The letter of its shortcut (`appShortcut`). It opens and closes it. */
  shortcutKey: LetterKey
  /** For the command palette. */
  description: string
  keywords: Array<string>
  /** The number on its button and beside its title. A hook. */
  useCount?: () => number
  /** What is wrong, in words; its button then has a small mark. A hook. */
  useAttention?: () => string | undefined
  /** The button in words, for its label. */
  label?: (count: number) => string
  /** The page: a `WindowPageFrame` with the content. Its code loads later. */
  Component: React.ComponentType<WindowPageProps>
  preload: () => Promise<unknown>
}

export type WindowPageId = "inbox" | "projects" | "machines"

export type WindowPageProps = {
  /** The machine of the shell behind the page. */
  shownMachineId: string
}

const inboxPage = preloadableLazy(async () => {
  const module = await import("@/features/smith/inbox-page")
  return module.InboxPage
})

const projectsPage = preloadableLazy(async () => {
  const module = await import("@/features/smith/projects-page")
  return module.ProjectsPage
})

const machinesPage = preloadableLazy(async () => {
  const module = await import("@/features/smith/machines-page")
  return module.MachinesPage
})

/** In the order of the sidebar. */
export const WINDOW_PAGES: ReadonlyArray<WindowPage> = [
  {
    id: "inbox",
    title: "Inbox",
    icon: InboxIcon,
    shortcutKey: "I",
    description: "Show the agents that need you",
    keywords: ["agent", "waiting", "question", "done", "unread"],
    useCount: useInboxCount,
    label: inboxLabel,
    Component: inboxPage.Component,
    preload: inboxPage.preload,
  },
  {
    id: "projects",
    title: "Projects",
    icon: FoldersIcon,
    shortcutKey: "W",
    description: "Show what goes on in each project",
    keywords: ["project", "folder", "overview", "git", "branch", "changes"],
    Component: projectsPage.Component,
    preload: projectsPage.preload,
  },
  {
    id: "machines",
    title: "Machines",
    icon: ServerIcon,
    inFooter: true,
    shortcutKey: "U",
    description: "Show how your computers do, update and repair them",
    keywords: ["computer", "ssh", "remote", "hub", "host", "update", "ports"],
    useAttention: useMachinesAttention,
    Component: machinesPage.Component,
    preload: machinesPage.preload,
  },
]

export function findWindowPage(id: string | undefined) {
  return WINDOW_PAGES.find((page) => page.id === id)
}

/** Goes to the pages and back. The object stays the same. */
export type WindowPages = {
  /** The page that the URL has now. For handlers; `useWindowPage` renders. */
  current: () => WindowPageId | undefined
  /** `byKeyboard`: the content of the page gets the focus. */
  open: (id: WindowPageId, options?: { byKeyboard?: boolean }) => void
  /** Show the agent behind the page. Does nothing without a page. */
  close: () => void
  /**
   * Whether a page is in front of the shell on the screen. After a change of
   * the URL, this changes with the next render.
   */
  isCovered: () => boolean
  /** Calls `listener` after `isCovered` changed; see `useCoverChange`. */
  subscribe: (listener: () => void) => () => void
  /** True one time after an `open` with `byKeyboard`. */
  takeKeyboardOpen: () => boolean
}

const WindowPagesContext = React.createContext<WindowPages | null>(null)
const WindowPageContext = React.createContext<WindowPageId | undefined>(
  undefined
)

export function WindowPagesProvider({
  pages,
  page,
  children,
}: {
  pages: WindowPages & {
    /** The page that the window rendered. */
    setShown: (page: WindowPageId | undefined) => void
  }
  page: WindowPageId | undefined
  children: React.ReactNode
}) {
  // After the layout effects of the shell, which subscribe.
  React.useLayoutEffect(() => pages.setShown(page), [page, pages])
  return (
    <WindowPagesContext value={pages}>
      <WindowPageContext value={page}>{children}</WindowPageContext>
    </WindowPagesContext>
  )
}

export function useWindowPages() {
  const pages = React.useContext(WindowPagesContext)
  if (!pages) throw new Error("useWindowPages needs a WindowPagesProvider")
  return pages
}

/**
 * Calls `onChange` when a page starts or stops covering the shell. The app
 * shell uses this, because `useWindowPage` in it renders the conversation.
 */
export function useCoverChange(onChange: () => void) {
  const pages = useWindowPages()
  const changed = React.useEffectEvent(onChange)
  React.useLayoutEffect(() => pages.subscribe(() => changed()), [pages])
}

/** The page that shows. While there is one, it covers the app shell. */
export function useWindowPage() {
  return React.useContext(WindowPageContext)
}
