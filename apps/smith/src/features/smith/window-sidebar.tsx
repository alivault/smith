import * as React from "react"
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
import {
  SidebarMachineGroups,
  useSidebarMachines,
} from "@/features/smith/machines"
import type { MachineInfo } from "@/features/smith/machine-store"
import {
  OtherMachineAgentSource,
  OtherMachineProjects,
  ProjectActions,
} from "@/features/smith/sidebar"
import { useSidebarLayout } from "@/features/smith/sidebar-display-settings"
import { useSidebarSwipe } from "@/features/smith/sidebar-swipe"
import { SplitSidebarBody } from "@/features/smith/sidebar-split-layout"
import {
  CornerInbox,
  InboxButton,
  InboxFeed,
} from "@/features/smith/sidebar-inbox"
import { sidebarSlotRef, useSidebarSlot } from "@/features/smith/sidebar-slots"
import { SidebarStrip } from "@/features/smith/sidebar-strip"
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
  const split = useSidebarLayout() === "split"
  const machines = useSidebarMachines(shownMachineId)
  const triggerRef = React.useRef<HTMLButtonElement>(null)
  const inboxSlot = useSidebarSlot("inbox", shownMachineId)
  const portalsSlot = useSidebarSlot("portals", shownMachineId)
  const portalContainer = usePortalContainer()
  const collapsed = !isMobile && state === "collapsed"
  const machineGroups = (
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
  )
  return (
    <>
      <InboxFeed machines={machines} />
      {collapsed && !hasStrip ? (
        <CornerInbox machines={machines} anchor={triggerRef} />
      ) : null}
      {isMobile ? null : (
        // The background covers the sidebar that slides under the button.
        <div
          className={cn(
            "fixed top-0 left-0 z-32 flex h-[calc(var(--header-height)-1px)] w-10 items-end justify-end pb-[7px]",
            hasStrip || state === "expanded" ? "bg-sidebar" : "bg-background"
          )}
        >
          <SidebarTrigger ref={triggerRef} />
        </div>
      )}
      <Sidebar
        collapsible="offcanvas"
        strip={
          <SidebarStrip
            shownMachineId={shownMachineId}
            inboxButton={
              <InboxButton machines={machines} shown={collapsed} side="right" />
            }
          />
        }
        className="border-r border-sidebar-border/70 pt-[env(safe-area-inset-top)]"
      >
        {/* In the split layout, its two parts scroll, not the whole sidebar. */}
        {/* The header (mark, Search, sidebar view) covers all machines. It
          stays above their groups and does not scroll. */}
        <div
          key={`top:${shownMachineId}`}
          ref={sidebarSlotRef("top", shownMachineId)}
          className="contents"
        />
        {/* The place of the inbox button is in that header. In the modal
            sheet, its list renders in the sheet, as the menus of the rows. */}
        <PortalContainerProvider value={portalsSlot ?? portalContainer ?? null}>
          {inboxSlot
            ? createPortal(
                <InboxButton machines={machines} shown={!collapsed} />,
                inboxSlot
              )
            : null}
        </PortalContainerProvider>
        <SidebarContent
          className={split ? "overflow-hidden pb-safe-0" : "safe-scroll-end"}
        >
          {split ? (
            <SplitSidebarBody
              shownMachineId={shownMachineId}
              projects={machineGroups}
            />
          ) : (
            machineGroups
          )}
        </SidebarContent>
        {/* The same place and size as in the icon strip, so its button does
            not move when the sidebar collapses. */}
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
