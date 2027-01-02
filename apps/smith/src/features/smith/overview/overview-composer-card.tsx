import * as React from "react"
import { XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { TitleTooltip } from "@/components/ui/tooltip"
import { formatFolderName } from "@/features/smith/app-shell-common"
import type { Point } from "@/features/smith/overview/overview-camera"
import type { OverviewEngine } from "@/features/smith/overview/overview-engine"
import { CARD } from "@/features/smith/overview/overview-layout"
import { ProjectIcon } from "@/features/smith/project-icon"
import { sidebarSlotRef } from "@/features/smith/sidebar-slots"
import { MachineProvider } from "@/lib/smith/machine-context"
import {
  overviewComposer,
  type OverviewLaunch,
} from "@/lib/smith/overview-composer"
import { cn } from "@/lib/utils"

const SHRINK_MS = 380
const SHRINK_EASING = "cubic-bezier(0.3, 0, 0.1, 1)"

const SHEET_CLASS =
  "inset-x-2 bottom-[max(0.5rem,var(--safe-bottom))] translate-y-0 starting:translate-y-8"
const FLOATING_CLASS =
  "top-0 left-0 w-[min(30rem,calc(100%-1.5rem))] will-change-transform"

function prefersReducedMotion() {
  return matchMedia("(prefers-reduced-motion: reduce)").matches
}

export function OverviewComposerCard({
  engine,
  shownMachineId,
  isMobile,
  zoom,
  opening,
  corner,
  launch,
}: {
  engine: OverviewEngine
  shownMachineId: string
  isMobile: boolean
  zoom: number
  opening: number
  corner: Point | undefined
  launch: OverviewLaunch | undefined
}) {
  const placeRef = React.useRef<HTMLDivElement>(null)
  const sizeRef = React.useRef({ width: 0, height: 0 })

  React.useLayoutEffect(() => {
    const place = placeRef.current
    if (!place) return
    return engine.holdCard(place, { corner, isPinned: isMobile })
  }, [engine, opening, corner, isMobile])

  return (
    <div
      ref={placeRef}
      data-overview-composer=""
      data-launched={launch ? "" : undefined}
      className={cn(
        "absolute z-20",
        isMobile ? SHEET_CLASS : FLOATING_CLASS,
        isMobile && "transition-transform duration-200",
        launch && "pointer-events-none"
      )}
    >
      {launch ? (
        <LaunchedCard
          launch={launch}
          from={sizeRef.current}
          zoom={zoom}
          isMobile={isMobile}
        />
      ) : (
        <div
          ref={(element) => {
            if (!element) return
            const observer = new ResizeObserver(() => {
              sizeRef.current = {
                width: element.offsetWidth,
                height: element.offsetHeight,
              }
            })
            observer.observe(element)
            return () => observer.disconnect()
          }}
          role="dialog"
          aria-label="New agent"
          className="relative scale-100 rounded-2xl border border-(--primary-text) bg-card p-1.5 opacity-100 shadow-2xl ring-4 ring-primary/15 transition-[opacity,scale] duration-200 motion-reduce:transition-none starting:scale-95 starting:opacity-0"
        >
          <div
            key={shownMachineId}
            ref={sidebarSlotRef("overview-composer", shownMachineId)}
            className="min-h-32"
          />
          <TitleTooltip title="Close" kbd="Esc">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Close"
              className="absolute top-2 right-2 text-muted-foreground"
              onClick={() => overviewComposer.close()}
            >
              <XIcon />
            </Button>
          </TitleTooltip>
        </div>
      )}
    </div>
  )
}

function LaunchedCard({
  launch,
  from,
  zoom,
  isMobile,
}: {
  launch: OverviewLaunch
  from: { width: number; height: number }
  zoom: number
  isMobile: boolean
}) {
  const cardRef = React.useRef<HTMLDivElement>(null)
  const startRef = React.useRef({ from, zoom })

  React.useLayoutEffect(() => {
    const { from: start, zoom: startZoom } = startRef.current
    if (!start.width || prefersReducedMotion()) return
    const shrink = cardRef.current?.animate(
      [
        {
          width: `${start.width / startZoom}px`,
          height: `${start.height / startZoom}px`,
        },
        { width: `${CARD.width}px`, height: `${CARD.height}px` },
      ],
      { duration: SHRINK_MS, easing: SHRINK_EASING }
    )
    return () => shrink?.cancel()
  }, [])

  return (
    <div
      ref={cardRef}
      role="status"
      aria-label={`Starting ${launch.title}`}
      style={{ ...CARD, scale: String(zoom) }}
      className={cn(
        "overflow-hidden rounded-xl border border-(--primary-text)/70 bg-card px-3 py-2.5 shadow-sm",
        isMobile ? "mx-auto origin-bottom" : "origin-top-left"
      )}
    >
      <div className="flex items-center gap-2.5">
        <MachineProvider machineId={launch.machineId}>
          <ProjectIcon
            project={launch.project}
            className="size-8 rounded-[7px]"
          />
        </MachineProvider>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-[13px] leading-5 font-semibold">
            <span className="min-w-0 flex-1 truncate">{launch.title}</span>
            <Spinner size="sm" aria-hidden="true" />
          </div>
          <p className="truncate text-[11px] leading-4 text-muted-foreground">
            {formatFolderName(launch.project)}
          </p>
        </div>
      </div>
    </div>
  )
}
