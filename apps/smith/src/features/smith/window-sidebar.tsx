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
import { InboxFeed } from "@/features/smith/inbox-feed"
import {
  SidebarMachineGroups,
  useHasMachineGroupsFor,
  useSidebarMachines,
} from "@/features/smith/machines"
import type { MachineInfo } from "@/features/smith/machine-store"
import {
  OtherMachineAgentSource,
  OtherMachineProjects,
  ProjectActions,
  SidebarAgentLists,
  useSidebarAgentSource,
} from "@/features/smith/sidebar"
import { useSidebarSwipe } from "@/features/smith/sidebar-swipe"
import { sidebarSlotRef, useSidebarSlot } from "@/features/smith/sidebar-slots"
import { SidebarStrip } from "@/features/smith/sidebar-strip"
import { WindowPageButtons } from "@/features/smith/window-page-buttons"
import { openMachine, queueMachineAction } from "@/lib/smith/machine"
import { MachineProvider } from "@/lib/smith/machine-context"
import { cn } from "@/lib/utils"

/**
 * The left sidebar of the window. The page draws it one time, above the app
 * shells of its machines, so the machine headings, their buttons, and the
 * scroll position stay when you switch machines. Like the machine list of
 * Herdr, each machine has the same heading and the same buttons.
 *
 * The shell of the shown machine fills the slots of its machine (see
 * `sidebar-slots.ts`): the search button, its live projects, and its
 * footer. The other machines show their projects from their hub
 * summaries.
 *
 * On the desktop, the button that opens and collapses the sidebar is over
 * the sidebar, the icon strip, or the first pane row: one button in the
 * corner of the window, which does not move and keeps the focus.
 */
export function WindowSidebar({ shownMachineId }: { shownMachineId: string }) {
  const { hasStrip, isMobile, state } = useSidebar()
  useSidebarSwipe()
  const machines = useSidebarMachines(shownMachineId)
  const hasGroups = useHasMachineGroupsFor(shownMachineId)
  const pagesSlot = useSidebarSlot("pages", shownMachineId)
  const stripPagesSlot = useSidebarSlot("strip-pages", shownMachineId)
  const portalsSlot = useSidebarSlot("portals", shownMachineId)
  const portalContainer = usePortalContainer()
  return (
    <>
      <InboxFeed machines={machines} />
      {isMobile ? null : (
        // The background covers the sidebar that slides under the button.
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
        {/* The header (mark, Search, New agent, pages) covers all machines. It
          stays above their groups and does not scroll. */}
        <div
          key={`top:${shownMachineId}`}
          ref={sidebarSlotRef("top", shownMachineId)}
          className="contents"
        />
        {/* The places of these buttons are in that header and in the strip.
            In the modal sheet, their tooltips render in the sheet. */}
        <PortalContainerProvider value={portalsSlot ?? portalContainer ?? null}>
          {pagesSlot ? createPortal(<WindowPageButtons />, pagesSlot) : null}
          {stripPagesSlot
            ? createPortal(<WindowPageButtons iconOnly />, stripPagesSlot)
            : null}
        </PortalContainerProvider>
        <SidebarContent className="safe-scroll-end">
          <PortalContainerProvider
            value={portalsSlot ?? portalContainer ?? null}
          >
            <SidebarAgentLists
              machines={machines}
              projectsAction={
                hasGroups ? undefined : (
                  <ShownMachineProjectActions machineId={shownMachineId} />
                )
              }
            >
              <SidebarMachineGroups
                shownMachineId={shownMachineId}
                shownContent={
                  <div
                    key={`content:${shownMachineId}`}
                    ref={sidebarSlotRef("content", shownMachineId)}
                    className="contents"
                  />
                }
                renderContent={(machine) => (
                  <MachineProvider machineId={machine.id}>
                    <OtherMachineProjects machine={machine} />
                  </MachineProvider>
                )}
                renderActions={(machine, shown) => (
                  <MachineProjectActions machine={machine} shown={shown} />
                )}
              />
            </SidebarAgentLists>
          </PortalContainerProvider>
        </SidebarContent>
        {/* As high as the bottom row of the icon strip. */}
        {isMobile ? null : (
          <div
            key={`bottom:${shownMachineId}`}
            ref={sidebarSlotRef("bottom", shownMachineId)}
            className="flex h-12 shrink-0 items-center border-t border-border/70 px-(--sidebar-gutter)"
          />
        )}
        {/* In the modal sheet, the menus of the rows render here. */}
        {isMobile ? (
          <div
            key={`portals:${shownMachineId}`}
            ref={sidebarSlotRef("portals", shownMachineId)}
          />
        ) : null}
        <SidebarRail />
        {/* The agents of the other machines, from their summaries. */}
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

/** Add project, when the sidebar has one machine and no heading for it. */
function ShownMachineProjectActions({ machineId }: { machineId: string }) {
  const { isMobile, setOpenMobile } = useSidebar()
  const source = useSidebarAgentSource(machineId)
  return (
    <ProjectActions
      alwaysVisible={source?.projects.length === 0}
      onOpenAddProjectDialog={() => {
        if (isMobile) setOpenMobile(false)
        queueMachineAction(machineId, { type: "add-project" })
      }}
    />
  )
}

/**
 * Add project on any machine. On the shown machine it opens the dialog at
 * once. On another machine it opens that machine with the dialog, because
 * the dialog completes paths and checks them on that machine.
 */
function MachineProjectActions({
  machine,
  shown,
}: {
  machine: MachineInfo
  shown: boolean
}) {
  const { isMobile, setOpenMobile } = useSidebar()
  if (!shown && machine.state !== "online") return null
  return (
    <ProjectActions
      title={shown ? "Add project" : `Add project on ${machine.label}`}
      showShortcut={shown}
      onOpenAddProjectDialog={() => {
        if (isMobile) setOpenMobile(false)
        if (shown) queueMachineAction(machine.id, { type: "add-project" })
        else openMachine(machine.id, { action: { type: "add-project" } })
      }}
    />
  )
}
