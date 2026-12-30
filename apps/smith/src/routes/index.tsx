import * as React from "react"
import { QueryClientProvider } from "@tanstack/react-query"
import { createFileRoute, useRouter } from "@tanstack/react-router"
import { createPortal } from "react-dom"
import { z } from "zod"

import { PortalContainerProvider } from "@/components/ui/portal-container"
import { SidebarProvider } from "@/components/ui/sidebar"
import { SmithAppShell } from "@/features/smith/app-shell"
import { BrowserColorSchemeSync } from "@/features/smith/browser-color-scheme-sync"
import { DeskPresenceReporter } from "@/features/smith/desk-presence-reporter"
import { MachineDialogs } from "@/features/smith/machines"
import { ServerConnectionPill } from "@/features/smith/server-connection-pill"
import { UiShowFollower } from "@/features/smith/ui-show-follower"
import {
  stepsToAgent,
  stepsToPage,
  type WindowPlace,
  type WindowStep,
} from "@/features/smith/window-navigation"
import {
  findWindowPage,
  WINDOW_PAGES,
  WindowPagesProvider,
  type WindowPageId,
} from "@/features/smith/window-pages"
import { WindowSidebar } from "@/features/smith/window-sidebar"
import type { SelectAgentNavigationOptions } from "@/features/smith/app-shell-types"
import {
  LOCAL_MACHINE_ID,
  normalizeMachineId,
  setMachineNavigator,
} from "@/lib/smith/machine"
import { MachineProvider } from "@/lib/smith/machine-context"
import { queryClientForMachine } from "@/lib/smith/query-client"
import { cn } from "@/lib/utils"
import { whenIdle } from "@/lib/when-idle"

const indexSearchSchema = z.object({
  agent: z.string().optional(),
  /** A remote machine of the hub; see `lib/smith/machine.ts`. */
  machine: z.string().optional(),
  /** A page of the window in front of the agent; see `window-pages.tsx`. */
  view: z.string().optional(),
})

type IndexSearch = z.infer<typeof indexSearchSchema>

export const Route = createFileRoute("/")({
  validateSearch: indexSearchSchema,
  component: App,
})

/** The agent that the app shell of each opened machine shows. */
type MachineWorkspaces = Record<string, { agentId?: string }>

function placeOfSearch({ agent, machine, view }: IndexSearch): WindowPlace {
  return {
    machineId: normalizeMachineId(machine),
    agentId: agent,
    page: findWindowPage(view)?.id,
  }
}

function searchOfPlace({ machineId, agentId, page }: WindowPlace): IndexSearch {
  return {
    ...(machineId === LOCAL_MACHINE_ID ? {} : { machine: machineId }),
    ...(agentId ? { agent: agentId } : {}),
    ...(page ? { view: page } : {}),
  }
}

/**
 * How everything goes to another agent, machine or page. It reads the place
 * from the URL at each call, because one click can call it more than one
 * time before React renders the first change. The object stays the same.
 */
function useWindowNavigation() {
  const navigate = Route.useNavigate()
  const router = useRouter()
  const [navigation] = React.useState(() => {
    let byKeyboard = false
    let shown: WindowPageId | undefined
    const listeners = new Set<() => void>()
    const place = () =>
      placeOfSearch(
        indexSearchSchema.parse(
          router.options.parseSearch(router.history.location.search)
        )
      )
    const take = (steps: Array<WindowStep>) => {
      for (const { place: next, replace } of steps) {
        void navigate({ search: searchOfPlace(next), replace })
        // The history joins two changes of one task; each step is an entry.
        router.history.flush()
      }
    }
    const showAgent = (
      machineId: string,
      agentId: string | undefined,
      options?: { replace?: boolean }
    ) => take(stepsToAgent(place(), { machineId, agentId }, options))
    const pages: React.ComponentProps<typeof WindowPagesProvider>["pages"] = {
      current: () => place().page,
      open: (id: WindowPageId, options) => {
        byKeyboard = options?.byKeyboard ?? false
        take(stepsToPage(place(), id))
      },
      close: () => {
        const { machineId, agentId, page } = place()
        if (page) showAgent(machineId, agentId)
      },
      isCovered: () => shown !== undefined,
      subscribe: (listener) => {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
      setShown: (page) => {
        const changed = (shown === undefined) !== (page === undefined)
        shown = page
        if (changed) for (const listener of listeners) listener()
      },
      takeKeyboardOpen: () => {
        const value = byKeyboard
        byKeyboard = false
        return value
      },
    }
    return { pages, place, showAgent }
  })
  return navigation
}

/**
 * The page keeps an app shell for each machine that it opened, like a
 * terminal multiplexer keeps a pane for each machine. The URL selects the
 * machine and the agent that show. The shells of the other machines stay
 * mounted in a hidden `Activity`: they keep their state (the composer text,
 * the right sidebar, open files), and their effects (the event stream,
 * window listeners) stop until they show again. A page of the window (the
 * inbox) can be in front of the shown shell.
 *
 * The window owns its window UI one time for all shells: the left sidebar
 * (`WindowSidebar`; the shown shell fills its slots), its open state, and
 * the dialogs about machines. Each shell owns only its machine's state.
 */
function App() {
  const {
    machineId: shownMachine,
    agentId: agent,
    page: pageId,
  } = placeOfSearch(Route.useSearch())
  const { pages, place, showAgent } = useWindowNavigation()
  const page = findWindowPage(pageId)

  const [workspaces, setWorkspaces] = React.useState<MachineWorkspaces>(() => ({
    [shownMachine]: { agentId: agent },
  }))
  // The URL is the source of the shown machine and agent: a click in the
  // sidebar and the back and forward buttons both change it.
  if (
    !(shownMachine in workspaces) ||
    workspaces[shownMachine]?.agentId !== agent
  ) {
    setWorkspaces((current) => ({
      ...current,
      [shownMachine]: { agentId: agent },
    }))
  }

  React.useEffect(() => {
    setMachineNavigator(showAgent)
    return () => setMachineNavigator(undefined)
  }, [showAgent])

  // A click on a push notification asks the service worker to open its
  // agent in this tab without a page load (see `public/sw.js`).
  React.useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator))
      return
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; url?: unknown } | null
      if (data?.type !== "smith:open-url" || typeof data.url !== "string")
        return
      let params: URLSearchParams
      try {
        params = new URL(data.url, window.location.origin).searchParams
      } catch {
        return
      }
      showAgent(
        normalizeMachineId(params.get("machine") ?? undefined),
        params.get("agent") ?? undefined
      )
    }
    navigator.serviceWorker.addEventListener("message", onMessage)
    return () =>
      navigator.serviceWorker.removeEventListener("message", onMessage)
  }, [showAgent])

  // The code of the pages comes before the user opens one.
  React.useEffect(
    () =>
      whenIdle(() => {
        for (const { preload } of WINDOW_PAGES)
          void preload().catch(() => undefined)
      }),
    []
  )

  const [selectAgent] = React.useState(
    () =>
      (
        machineId: string,
        nextAgentId: string | undefined,
        options: SelectAgentNavigationOptions | undefined
      ) => {
        const nextRouteAgentId = nextAgentId || undefined
        // A hidden shell changes its own agent (for example when a request
        // that started before the switch ends). It does not take the page back.
        if (machineId !== place().machineId) {
          setWorkspaces((current) =>
            current[machineId]?.agentId === nextRouteAgentId
              ? current
              : { ...current, [machineId]: { agentId: nextRouteAgentId } }
          )
          return
        }
        showAgent(machineId, nextRouteAgentId, { replace: options?.replace })
      }
  )

  return (
    <SidebarProvider className="h-full flex-col overflow-hidden bg-background [--header-height:calc(3rem+env(safe-area-inset-top))]">
      <WindowPagesProvider pages={pages} page={pageId}>
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <WindowSidebar shownMachineId={shownMachine} />
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {/* A page of the window covers the shell. The shell keeps its
                size, so its conversation keeps its place and follows its
                end, and it is there at once when the page closes. The
                sidebar and the dialogs of the shell are not in this element,
                so they work as before. */}
            <div
              inert={page !== undefined}
              data-shells=""
              className={cn(
                "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
                page && "invisible"
              )}
            >
              {Object.entries(workspaces).map(([machineId, workspace]) => (
                <React.Activity
                  key={machineId}
                  mode={machineId === shownMachine ? "visible" : "hidden"}
                >
                  <MachineShell
                    machineId={machineId}
                    agentId={
                      machineId === shownMachine ? agent : workspace.agentId
                    }
                    onSelectAgent={selectAgent}
                  />
                </React.Activity>
              ))}
            </div>
            {/* Always here: in WebKit, a new sibling of a conversation makes
                the browser lay out the whole conversation again. */}
            <div className="pointer-events-none absolute inset-0 isolate flex *:pointer-events-auto">
              {page ? (
                <React.Suspense>
                  <page.Component key={page.id} shownMachineId={shownMachine} />
                </React.Suspense>
              ) : null}
            </div>
          </div>
        </div>
        <MachineDialogs shownMachineId={shownMachine} />
        <UiShowFollower
          shownMachineId={shownMachine}
          shownAgentId={page ? undefined : agent}
          onNavigate={showAgent}
        />
        <BrowserColorSchemeSync />
        <DeskPresenceReporter />
        <ServerConnectionPill />
      </WindowPagesProvider>
    </SidebarProvider>
  )
}

/**
 * One machine's app shell in its frame: its machine, its query cache, and a
 * container for its floating UI. The container is a portal at the top of the
 * `Activity`, so the hidden `Activity` hides it too: a menu that was open
 * when the shell hid does not stay on the screen.
 */
function MachineShell({
  machineId,
  agentId,
  onSelectAgent,
}: {
  machineId: string
  agentId: string | undefined
  /** Stays the same, so a page of the window does not render the shell. */
  onSelectAgent: (
    machineId: string,
    agentId: string | undefined,
    options: SelectAgentNavigationOptions | undefined
  ) => void
}) {
  const [portalContainer, setPortalContainer] =
    React.useState<HTMLElement | null>(null)
  return (
    <>
      {createPortal(
        <div ref={setPortalContainer} data-machine-portals={machineId} />,
        document.body
      )}
      {/* `isInShownMachineShell` finds the shell by this attribute. */}
      <div data-machine-shell={machineId} className="contents">
        <MachineProvider machineId={machineId}>
          <QueryClientProvider client={queryClientForMachine(machineId)}>
            <PortalContainerProvider value={portalContainer}>
              <SmithAppShell
                agentId={agentId}
                onSelectAgent={(nextAgentId, options) =>
                  onSelectAgent(machineId, nextAgentId, options)
                }
              />
            </PortalContainerProvider>
          </QueryClientProvider>
        </MachineProvider>
      </div>
    </>
  )
}
