import * as React from "react"
import {
  MessageCircleQuestionIcon,
  MinusIcon,
  PlusIcon,
  SquarePenIcon,
  SquareTerminalIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { TitleTooltip } from "@/components/ui/tooltip"
import { useSmithEvent } from "@/features/smith/agent/events"
import { OverviewComposerCard } from "@/features/smith/overview/overview-composer-card"
import { OverviewEngine } from "@/features/smith/overview/overview-engine"
import {
  nodesWithStatus,
  overviewCounts,
  overviewDraftKey,
  overviewDraftNode,
  overviewForest,
  overviewNodeKey,
  overviewNodeKeyOfReference,
  type OverviewNode,
  type OverviewStatus,
} from "@/features/smith/overview/overview-forest"
import { OverviewLayout } from "@/features/smith/overview/overview-layout"
import { useNewAgentDrafts } from "@/features/smith/overview/use-new-agent-drafts"
import { OverviewMenu } from "@/features/smith/overview/overview-menu"
import { OverviewNodeView } from "@/features/smith/overview/overview-node"
import { pinId } from "@/features/smith/agent-rows"
import { useOrderedAgentSources } from "@/features/smith/sidebar"
import { useMachines } from "@/features/smith/machine-store"
import { useIsMobile } from "@/hooks/use-mobile"
import { openMachine } from "@/lib/smith/machine"
import { overviewComposer } from "@/lib/smith/overview-composer"
import { cn } from "@/lib/utils"

const CLOCK_MS = 5000
const LAUNCH_PATIENCE_MS = 10_000
const POINTER_TO_CORNER = 28
const PIN_SEPARATOR = "\0"
const DESKTOP_FRAME = {
  insets: { top: 32, right: 40, bottom: 88, left: 40 },
  minFitZoom: 0.5,
}
const PHONE_FRAME = {
  insets: { top: 16, right: 16, bottom: 96, left: 16 },
  minFitZoom: 0.62,
}

function phoneFrame(bar: HTMLElement | null) {
  const barBottom = bar ? bar.offsetTop + bar.offsetHeight : 0
  const { insets, minFitZoom } = PHONE_FRAME
  return { insets: { ...insets, top: insets.top + barBottom }, minFitZoom }
}

function isOnNode(target: EventTarget) {
  return (
    target instanceof Element && target.closest("[data-overview-node]") !== null
  )
}

function useClock() {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_MS)
    return () => clearInterval(timer)
  }, [])
  return now
}

const BAR_CLASS =
  "pointer-events-auto flex items-center rounded-xl border bg-card/85 p-1 shadow-sm backdrop-blur-md"

export function OverviewPage({ shownMachineId }: { shownMachineId: string }) {
  const isMobile = useIsMobile()
  const { machines, loaded } = useMachines()
  const [engine] = React.useState(() => new OverviewEngine())
  const [layout] = React.useState(() => new OverviewLayout())
  const pageRef = React.useRef<HTMLDivElement>(null)
  const surfaceRef = React.useRef<HTMLDivElement>(null)
  const canvasRef = React.useRef<HTMLCanvasElement>(null)
  const worldRef = React.useRef<HTMLDivElement>(null)
  const phoneBarRef = React.useRef<HTMLDivElement>(null)
  const view = React.useSyncExternalStore(engine.subscribe, engine.view)
  const now = useClock()
  const pins = useOrderedAgentSources(machines)
    .flatMap(({ machineId, pinnedAgentKeys }) =>
      pinnedAgentKeys.map((key) => pinId({ machineId, key }))
    )
    .toSorted()
    .join(PIN_SEPARATOR)
  const composer = React.useSyncExternalStore(
    overviewComposer.subscribe,
    overviewComposer.state
  )
  const { launch } = composer
  const drafts = useNewAgentDrafts(machines)
  const openDraftKey = composer.isOpen
    ? overviewDraftKey(shownMachineId, composer.project ?? "")
    : ""
  const forest = React.useMemo(
    () => [
      ...overviewForest(machines, new Set(pins.split(PIN_SEPARATOR))),
      ...drafts
        .map(overviewDraftNode)
        .filter(({ key }) => key !== openDraftKey),
    ],
    [machines, pins, drafts, openDraftKey]
  )
  const counts = overviewCounts(forest)
  const [menu, setMenu] = React.useState<{
    isOpen: boolean
    node: OverviewNode | undefined
  }>({ isOpen: false, node: undefined })
  const changeMenu = (isOpen: boolean, key: string | undefined) => {
    engine.letGoOfPointers()
    setMenu((current) => ({
      isOpen,
      node: isOpen
        ? view.places.find(({ node }) => node.key === key)?.node
        : current.node,
    }))
  }

  const holdsCard = composer.isOpen || Boolean(launch)

  React.useLayoutEffect(() => overviewComposer.showOverview(), [])

  React.useLayoutEffect(() => {
    if (!composer.isOpen) pageRef.current?.focus({ preventScroll: true })
  }, [composer.isOpen])

  React.useLayoutEffect(() => {
    if (!surfaceRef.current || !canvasRef.current || !worldRef.current) return
    return engine.attach(
      surfaceRef.current,
      canvasRef.current,
      worldRef.current,
      isMobile ? phoneFrame(phoneBarRef.current) : DESKTOP_FRAME
    )
  }, [engine, isMobile])

  React.useLayoutEffect(() => {
    const surface = surfaceRef.current
    if (!surface) return
    engine.setScene(
      layout.scene(forest, {
        width: Math.max(1, surface.clientWidth),
        height: Math.max(1, surface.clientHeight),
      })
    )
  }, [engine, layout, forest])

  const launchedKey = launch?.agentId
    ? overviewNodeKey(launch.machineId, launch.agentId)
    : undefined
  const hasLanded = view.places.some(({ node }) => node.key === launchedKey)
  React.useLayoutEffect(() => {
    if (!launch) return
    if (hasLanded && launchedKey) {
      engine.flyFromCard(launchedKey)
      overviewComposer.endLaunch(launch)
      return
    }
    const timer = setTimeout(
      () => overviewComposer.endLaunch(launch),
      LAUNCH_PATIENCE_MS
    )
    return () => clearTimeout(timer)
  }, [engine, launch, launchedKey, hasLanded])

  useSmithEvent("smith:agent-message", ({ machineId, from, to, text }) =>
    engine.addMessage(
      overviewNodeKeyOfReference(machineId, from),
      overviewNodeKeyOfReference(machineId, to),
      text
    )
  )

  const lastShown = React.useRef<Partial<Record<OverviewStatus, string>>>({})
  const showNext = (status: OverviewStatus) => {
    const keys = nodesWithStatus(forest, status).map(({ key }) => key)
    const next = keys[keys.indexOf(lastShown.current[status] ?? "") + 1]
    const key = next ?? keys[0]
    if (!key) return
    lastShown.current[status] = key
    engine.show(key)
  }
  const startNewAgent = () =>
    openMachine(shownMachineId, { action: { type: "new-agent" } })
  const isEmpty =
    loaded && !holdsCard && view.places.length === 0 && forest.length === 0

  const onKey = React.useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat) return
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    const target = event.target instanceof Element ? event.target : null
    if (target !== document.body && !pageRef.current?.contains(target)) return
    if (event.key === "Escape") {
      overviewComposer.close()
      return
    }
    if (event.key.toLowerCase() !== "n") return
    if (target?.closest("input, textarea, [contenteditable]")) return
    event.preventDefault()
    startNewAgent()
  })
  React.useEffect(() => {
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  return (
    <div
      ref={pageRef}
      tabIndex={-1}
      data-overview-page=""
      data-no-sidebar-swipe=""
      className="absolute inset-0 z-30 overflow-hidden bg-background outline-none"
    >
      <OverviewMenu
        target={menu.node}
        forest={forest}
        shownMachineId={shownMachineId}
        onOpenChange={changeMenu}
        onZoom={(key) => engine.showGroup(key)}
        onFit={() => engine.fit()}
      >
        <div
          ref={surfaceRef}
          className="absolute inset-0 cursor-grab touch-none select-none data-dragging:cursor-grabbing data-dragging:[&_*]:cursor-grabbing"
          onClick={(event) => {
            if (!isOnNode(event.target)) overviewComposer.close()
          }}
          onDoubleClick={(event) => {
            if (isOnNode(event.target)) return
            overviewComposer.aim({
              x: event.clientX - POINTER_TO_CORNER,
              y: event.clientY - POINTER_TO_CORNER,
            })
            startNewAgent()
          }}
        >
          <canvas
            ref={canvasRef}
            className={cn(
              "absolute inset-0 size-full transition-opacity duration-300",
              composer.isOpen && "opacity-45"
            )}
          />
          <div
            ref={worldRef}
            data-far={view.isFar ? "" : undefined}
            className={cn(
              "group/overview absolute top-0 left-0 size-0 origin-top-left transition-opacity duration-300",
              composer.isOpen && "pointer-events-none opacity-45"
            )}
          >
            {view.places.map((place) => (
              <OverviewNodeView
                key={place.node.key}
                place={place}
                now={now}
                hasMenu={menu.isOpen && menu.node?.key === place.node.key}
                attach={engine.attachNode}
                onFocus={(key) => engine.keepInView(key)}
                onHover={(key) => engine.hover(key)}
              />
            ))}
          </div>
        </div>
      </OverviewMenu>
      {holdsCard ? (
        <OverviewComposerCard
          engine={engine}
          shownMachineId={shownMachineId}
          isMobile={isMobile}
          zoom={view.zoom}
          opening={composer.opening}
          corner={composer.corner}
          launch={composer.isOpen ? undefined : launch}
        />
      ) : null}
      {isMobile ? (
        <div
          ref={phoneBarRef}
          className={cn(
            BAR_CLASS,
            "absolute top-[calc(env(safe-area-inset-top)+0.75rem)] left-3 gap-1"
          )}
        >
          <SidebarTrigger />
          {isEmpty ? null : (
            <Button
              variant="ghost"
              size="icon"
              aria-label="New agent"
              onClick={startNewAgent}
            >
              <SquarePenIcon />
            </Button>
          )}
        </div>
      ) : null}
      {isEmpty ? (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center">
          <div>
            <p className="text-lg font-semibold">All quiet</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Nothing is running, and you have read everything.
            </p>
          </div>
          <Button className="pointer-events-auto" onClick={startNewAgent}>
            <SquarePenIcon />
            New agent
          </Button>
        </div>
      ) : (
        <div className="pointer-events-none absolute inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+0.75rem)] flex items-end justify-between gap-2">
          <div
            className={cn(
              BAR_CLASS,
              "min-w-0 [scrollbar-width:none] overflow-x-auto empty:hidden"
            )}
          >
            <Count
              count={counts.working}
              label="working"
              icon={<Spinner size="xs" aria-hidden="true" />}
              onClick={() => showNext("working")}
            />
            <Count
              count={counts.asks}
              label={counts.asks === 1 ? "asks you" : "ask you"}
              icon={
                <MessageCircleQuestionIcon className="size-3 text-warning" />
              }
              onClick={() => showNext("asks")}
            />
            <Count
              count={counts.unread}
              label="unread"
              icon={<span className="size-2 rounded-full bg-primary" />}
              onClick={() => showNext("unread")}
            />
            <Count
              count={counts.jobs}
              label={counts.jobs === 1 ? "job" : "jobs"}
              icon={<SquareTerminalIcon className="size-3 text-success" />}
              onClick={() => showNext("job")}
            />
          </div>
          <div className={cn(BAR_CLASS, "ml-auto")}>
            {isMobile ? null : (
              <>
                <TitleTooltip title="Zoom out">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Zoom out"
                    onClick={() => engine.zoomBy(1 / 1.3)}
                  >
                    <MinusIcon />
                  </Button>
                </TitleTooltip>
                <TitleTooltip title="Zoom to 100%">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-12 px-0 text-xs font-normal tabular-nums"
                    onClick={() => engine.zoomTo(1)}
                  >
                    {Math.round(view.zoom * 100)}%
                  </Button>
                </TitleTooltip>
                <TitleTooltip title="Zoom in">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Zoom in"
                    onClick={() => engine.zoomBy(1.3)}
                  >
                    <PlusIcon />
                  </Button>
                </TitleTooltip>
              </>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="text-xs"
              onClick={() => engine.fit()}
            >
              Fit
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

function Count({
  count,
  label,
  icon,
  onClick,
}: {
  count: number
  label: string
  icon: React.ReactNode
  onClick: () => void
}) {
  if (count === 0) return null
  return (
    <Button
      variant="ghost"
      size="sm"
      className="gap-1.5 px-2 text-xs font-normal"
      onClick={onClick}
    >
      {icon}
      <span className="font-semibold tabular-nums">{count}</span>
      {label}
    </Button>
  )
}
