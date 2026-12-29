import { useSidebar } from "@/components/ui/sidebar"
import { useSmithEvent } from "@/features/smith/agent/events"
import { expandMachineGroup } from "@/features/smith/machines"
import {
  collapsedProjectStoreFor,
  projectsSection,
} from "@/features/smith/sidebar-view-state"
import { uiShowPlan, type UiShowPlan } from "@/features/smith/ui-show"

/** How long a shown project stays highlighted. */
const HIGHLIGHT_MS = 1600
/** How long the page looks for the project's section after it opens. */
const FIND_MS = 1500

/** The section of a project in the sidebar (see `ProjectAgentGroup`). */
function findProjectSection(machineId: string, project: string) {
  const selector = `[data-sidebar-project="${CSS.escape(project)}"]`
  for (const element of document.querySelectorAll<HTMLElement>(selector))
    if (element.dataset.sidebarMachine === machineId) return element
  return undefined
}

/**
 * Open a project's section: open Projects, its machine's group and the
 * project, then scroll it into view and highlight it. The section can draw a moment
 * later (after a route change), so the page looks for it a few times.
 */
function revealProject(reveal: NonNullable<UiShowPlan["reveal"]>) {
  projectsSection.choose("open")
  expandMachineGroup(reveal.machineId)
  collapsedProjectStoreFor(reveal.machineId).setCollapsed(reveal.project, false)
  const started = performance.now()
  const look = () => {
    const section = findProjectSection(reveal.machineId, reveal.project)
    if (!section) {
      if (performance.now() - started < FIND_MS) window.setTimeout(look, 100)
      return
    }
    section.scrollIntoView({ block: "nearest", behavior: "smooth" })
    if (!reveal.highlight) return
    section.dataset.uiShowHighlight = ""
    window.setTimeout(() => {
      delete section.dataset.uiShowHighlight
    }, HIGHLIGHT_MS)
  }
  window.requestAnimationFrame(look)
}

/**
 * Follows `ui_show` (see `ui-show.ts`): goes to the agent, or opens the
 * project's section in the sidebar. One for the page, in the route.
 */
export function UiShowFollower({
  shownMachineId,
  shownAgentId,
  onNavigate,
}: {
  shownMachineId: string
  shownAgentId: string | undefined
  onNavigate: (machineId: string, agentId: string) => void
}) {
  const { isMobile, setOpenMobile } = useSidebar()
  useSmithEvent("smith:ui-show", (detail) => {
    const plan = uiShowPlan(
      { type: "ui_show", ...detail },
      { machineId: shownMachineId, agentId: shownAgentId }
    )
    if (plan.navigate)
      onNavigate(plan.navigate.machineId, plan.navigate.agentId)
    if (plan.reveal) {
      // On a phone, the sidebar is a sheet: open it to show a project.
      if (isMobile && !plan.navigate) setOpenMobile(true)
      revealProject(plan.reveal)
    }
  })
  return null
}
