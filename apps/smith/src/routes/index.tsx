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
import { CustomThemesLoader } from "@/features/smith/custom-themes"
import { OverviewPage } from "@/features/smith/overview/overview-page"
import { useOverviewAtStart } from "@/features/smith/overview/use-overview-at-start"
import { ProjectsPage } from "@/features/smith/projects-page"
import { InboxController } from "@/features/smith/inbox"
import { MachineDialogs } from "@/features/smith/machines"
import { ServerConnectionPill } from "@/features/smith/server-connection-pill"
import { UiShowFollower } from "@/features/smith/ui-show-follower"
import { WindowSidebar } from "@/features/smith/window-sidebar"
import type { SelectAgentNavigationOptions } from "@/features/smith/app-shell-types"
import {
  LOCAL_MACHINE_ID,
  normalizeMachineId,
  setMachineNavigator,
  WINDOW_VIEWS,
  type WindowView,
} from "@/lib/smith/machine"
import { MachineProvider } from "@/lib/smith/machine-context"
import { queryClientForMachine } from "@/lib/smith/query-client"
import { cn } from "@/lib/utils"

const indexSearchSchema = z.object({
  agent: z.string().optional(),
  machine: z.string().optional(),
  view: z.enum(WINDOW_VIEWS).optional().catch(undefined),
})

type IndexSearch = z.infer<typeof indexSearchSchema>

export const Route = createFileRoute("/")({
  validateSearch: indexSearchSchema,
  component: App,
})

type MachineWorkspaces = Record<string, { agentId?: string }>

type WindowPlace = {
  machineId: string
  agentId?: string
  view?: WindowView
}

function placeOfSearch({ agent, machine, view }: IndexSearch): WindowPlace {
  return {
    machineId: normalizeMachineId(machine),
    agentId: agent,
    view: agent ? undefined : view,
  }
}

type ShowAgentOptions = Pick<SelectAgentNavigationOptions, "replace" | "view">

function useWindowNavigation() {
  const navigate = Route.useNavigate()
  const router = useRouter()
  const [navigation] = React.useState(() => {
    const place = () =>
      placeOfSearch(
        indexSearchSchema.parse(
          router.options.parseSearch(router.history.location.search)
        )
      )
    const showAgent = (
      machineId: string,
      agentId: string | undefined,
      { replace = false, view: nextView }: ShowAgentOptions = {}
    ) => {
      const current = place()
      const isSamePlace =
        current.machineId === machineId && current.agentId === agentId
      const view = agentId
        ? undefined
        : (nextView ?? (isSamePlace && replace ? current.view : undefined))
      if (isSamePlace && current.view === view) return
      void navigate({
        search: {
          ...(machineId === LOCAL_MACHINE_ID ? {} : { machine: machineId }),
          ...(agentId ? { agent: agentId } : {}),
          ...(view ? { view } : {}),
        },
        replace,
      })
    }
    return { place, showAgent }
  })
  return navigation
}

function App() {
  const {
    machineId: shownMachine,
    agentId: agent,
    view,
  } = placeOfSearch(Route.useSearch())
  const { place, showAgent } = useWindowNavigation()

  const [workspaces, setWorkspaces] = React.useState<MachineWorkspaces>(() => ({
    [shownMachine]: { agentId: agent },
  }))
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

  const [selectAgent] = React.useState(
    () =>
      (
        machineId: string,
        nextAgentId: string | undefined,
        options: SelectAgentNavigationOptions | undefined
      ) => {
        const nextRouteAgentId = nextAgentId || undefined
        if (machineId !== place().machineId) {
          setWorkspaces((current) =>
            current[machineId]?.agentId === nextRouteAgentId
              ? current
              : { ...current, [machineId]: { agentId: nextRouteAgentId } }
          )
          return
        }
        showAgent(machineId, nextRouteAgentId, {
          replace: options?.replace,
          view: options?.view,
        })
      }
  )

  const isDeciding = useOverviewAtStart({
    machineId: shownMachine,
    hasPlace: Boolean(agent || view),
  })
  const coversShell = view === "overview" || view === "projects" || isDeciding

  return (
    <SidebarProvider className="h-full flex-col overflow-hidden bg-background [--header-height:calc(3rem+env(safe-area-inset-top))]">
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <WindowSidebar shownMachineId={shownMachine} view={view} />
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <div
            inert={coversShell}
            className={cn(
              "relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
              coversShell && "invisible"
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
                  view={machineId === shownMachine ? view : undefined}
                  onSelectAgent={selectAgent}
                />
              </React.Activity>
            ))}
          </div>
          {view === "overview" ? (
            <OverviewPage shownMachineId={shownMachine} />
          ) : null}
          {view === "projects" ? (
            <ProjectsPage shownMachineId={shownMachine} />
          ) : null}
        </div>
      </div>
      <InboxController shownMachineId={shownMachine} />
      <MachineDialogs shownMachineId={shownMachine} />
      <CustomThemesLoader />
      <UiShowFollower
        shownMachineId={shownMachine}
        shownAgentId={agent}
        onNavigate={showAgent}
      />
      <BrowserColorSchemeSync />
      <DeskPresenceReporter />
      <ServerConnectionPill />
    </SidebarProvider>
  )
}

function MachineShell({
  machineId,
  agentId,
  view,
  onSelectAgent,
}: {
  machineId: string
  agentId: string | undefined
  view: WindowView | undefined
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
      <div data-machine-shell={machineId} className="contents">
        <MachineProvider machineId={machineId}>
          <QueryClientProvider client={queryClientForMachine(machineId)}>
            <PortalContainerProvider value={portalContainer}>
              <SmithAppShell
                agentId={agentId}
                view={view}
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
