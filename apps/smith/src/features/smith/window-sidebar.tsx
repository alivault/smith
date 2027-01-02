import { createPortal } from "react-dom"

import {
  PortalContainerProvider,
  usePortalContainer,
} from "@/components/ui/portal-container"
import {
  Sidebar,
  SidebarContent,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar"
import { OverviewButton } from "@/features/smith/overview/overview-button"
import { InboxButton } from "@/features/smith/inbox"
import { InboxFeed } from "@/features/smith/inbox-feed"
import { useSidebarMachines } from "@/features/smith/machines"
import {
  OtherMachineAgentSource,
  SidebarAgentLists,
} from "@/features/smith/sidebar"
import { useSidebarSwipe } from "@/features/smith/sidebar-swipe"
import { sidebarSlotRef, useSidebarSlot } from "@/features/smith/sidebar-slots"
import { SidebarStrip } from "@/features/smith/sidebar-strip"
import { MachineProvider } from "@/lib/smith/machine-context"
import { cn } from "@/lib/utils"

export function WindowSidebar({
  shownMachineId,
  isOverview,
}: {
  shownMachineId: string
  isOverview: boolean
}) {
  const { hasStrip, isMobile, state } = useSidebar()
  useSidebarSwipe()
  const machines = useSidebarMachines(shownMachineId)
  const overviewSlot = useSidebarSlot("overview", shownMachineId)
  const stripOverviewSlot = useSidebarSlot("strip-overview", shownMachineId)
  const inboxSlot = useSidebarSlot("inbox", shownMachineId)
  const stripInboxSlot = useSidebarSlot("strip-inbox", shownMachineId)
  const portalsSlot = useSidebarSlot("portals", shownMachineId)
  const portalContainer = usePortalContainer()
  return (
    <>
      <InboxFeed machines={machines} />
      {isMobile ? null : (
        <div
          className={cn(
            "fixed top-0 left-0 z-32 flex h-[calc(var(--header-height)-1px)] w-10 items-end justify-end pb-[7px]",
            hasStrip || state === "expanded" ? "bg-sidebar" : "bg-background"
          )}
        >
          <SidebarTrigger />
        </div>
      )}
      <Sidebar
        collapsible="offcanvas"
        strip={<SidebarStrip shownMachineId={shownMachineId} />}
        className="border-r border-sidebar-border/70 pt-[env(safe-area-inset-top)]"
      >
        <div
          key={`top:${shownMachineId}`}
          ref={sidebarSlotRef("top", shownMachineId)}
          className="contents"
        />
        <PortalContainerProvider value={portalsSlot ?? portalContainer ?? null}>
          {overviewSlot
            ? createPortal(
                <OverviewButton
                  shownMachineId={shownMachineId}
                  isShown={isOverview}
                />,
                overviewSlot
              )
            : null}
          {stripOverviewSlot
            ? createPortal(
                <OverviewButton
                  shownMachineId={shownMachineId}
                  isShown={isOverview}
                  iconOnly
                />,
                stripOverviewSlot
              )
            : null}
          {inboxSlot ? createPortal(<InboxButton />, inboxSlot) : null}
          {stripInboxSlot
            ? createPortal(<InboxButton iconOnly />, stripInboxSlot)
            : null}
        </PortalContainerProvider>
        <SidebarContent className="safe-scroll-end pb-2">
          <PortalContainerProvider
            value={portalsSlot ?? portalContainer ?? null}
          >
            <SidebarAgentLists
              machines={machines}
              shownMachineId={shownMachineId}
            />
          </PortalContainerProvider>
        </SidebarContent>
        {isMobile ? null : (
          <div
            key={`bottom:${shownMachineId}`}
            ref={sidebarSlotRef("bottom", shownMachineId)}
            className="flex h-12 shrink-0 items-center border-t border-border/70 px-(--sidebar-gutter)"
          />
        )}
        {isMobile ? (
          <div
            key={`portals:${shownMachineId}`}
            ref={sidebarSlotRef("portals", shownMachineId)}
          />
        ) : null}
        <SidebarRail />
        {machines
          .filter((machine) => machine.id !== shownMachineId)
          .map((machine) => (
            <MachineProvider key={machine.id} machineId={machine.id}>
              <OtherMachineAgentSource machine={machine} />
            </MachineProvider>
          ))}
      </Sidebar>
    </>
  )
}
