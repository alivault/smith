import * as React from "react"
import { PlayIcon, SquarePenIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
} from "@/components/ui/sidebar"
import { OTHER_AGENTS_SHOWN } from "@/features/smith/project-agents"
import { ShownProjectContext } from "@/features/smith/shown-project"
import {
  ProjectTabAgentRow,
  SidebarRowButton,
  useProjectAgentLists,
  useSidebarAgentSource,
  type SidebarAgentSource,
} from "@/features/smith/sidebar"
import { useIsMobile } from "@/hooks/use-mobile"
import { queueMachineAction } from "@/lib/smith/machine"
import { useMachineId } from "@/lib/smith/machine-context"

const TEXT_INDENT =
  "pl-[calc(var(--sidebar-item-pad)+var(--sidebar-icon)+var(--sidebar-gap))]"

export function ProjectPanel() {
  const { project } = React.use(ShownProjectContext)
  const source = useSidebarAgentSource(useMachineId())
  if (!project || !source) return null
  return <ProjectAgents key={project} project={project} source={source} />
}

function ProjectAgents({
  project,
  source,
}: {
  project: string
  source: SidebarAgentSource
}) {
  const [older, setOlder] = React.useState(0)
  const { mainKey, subagents, others, olderCount } = useProjectAgentLists(
    source,
    project,
    older
  )
  const { isStart } = React.use(ShownProjectContext)
  const rowKeys = [...(mainKey ? [mainKey] : []), ...subagents, ...others]
  const rows = { source, rowKeys }
  return (
    <div
      data-project-panel=""
      className="h-full overflow-y-auto overscroll-contain pb-6 text-sidebar-foreground"
    >
      {mainKey ? (
        <AgentSection {...rows} title="Main agent" keys={[mainKey]} isMain />
      ) : isStart ? null : (
        <AgentSection {...rows} title="Main agent" keys={[]}>
          <SidebarRowButton
            className="text-muted-foreground"
            onClick={() =>
              queueMachineAction(source.machineId, {
                type: "open-project",
                project,
              })
            }
          >
            <PlayIcon />
            Start a main agent
          </SidebarRowButton>
        </AgentSection>
      )}
      {subagents.length > 0 ? (
        <AgentSection {...rows} title="Subagents" keys={subagents} />
      ) : null}
      <AgentSection
        {...rows}
        title="Other agents"
        keys={others}
        action={
          <NewAgentInProject project={project} machineId={source.machineId} />
        }
      >
        {olderCount > 0 || older > 0 ? (
          <SidebarRowButton
            className={`${TEXT_INDENT} text-muted-foreground`}
            onClick={() =>
              setOlder(olderCount > 0 ? older + OTHER_AGENTS_SHOWN * 2 : 0)
            }
          >
            {olderCount > 0 ? `Show ${olderCount} older` : "Show less"}
          </SidebarRowButton>
        ) : null}
      </AgentSection>
    </div>
  )
}

function NewAgentInProject({
  project,
  machineId,
}: {
  project: string
  machineId: string
}) {
  const isMobile = useIsMobile()
  return (
    <Button
      variant="ghost"
      size={isMobile ? "default" : "sm"}
      className="text-foreground"
      onClick={() =>
        queueMachineAction(machineId, { type: "new-agent", project })
      }
    >
      <SquarePenIcon />
      New agent
    </Button>
  )
}

function AgentSection({
  title,
  keys,
  source,
  rowKeys,
  isMain = false,
  action,
  children,
}: {
  title: string
  keys: ReadonlyArray<string>
  source: SidebarAgentSource
  rowKeys: ReadonlyArray<string>
  isMain?: boolean
  action?: React.ReactNode
  children?: React.ReactNode
}) {
  return (
    <section data-project-section={title} className="pt-2">
      <SidebarGroup className="flex-row items-center justify-between py-1">
        <SidebarGroupLabel>{title}</SidebarGroupLabel>
        {action}
      </SidebarGroup>
      <SidebarGroup className="py-0">
        <SidebarMenu>
          {keys.map((key) => (
            <ProjectTabAgentRow
              key={key}
              entryKey={key}
              source={source}
              tab={{ isMain, rowKeys }}
            />
          ))}
        </SidebarMenu>
        {children}
      </SidebarGroup>
    </section>
  )
}
