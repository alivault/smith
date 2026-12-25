import { ServerIcon } from "../ui/icons.ts"
import { cn } from "../ui/utils.ts"
import type { WorkspaceId } from "@earendil-works/pi-roam/v1"
import { Project } from "@earendil-works/pi-roam/v1/coding"
import {
  type MachineId,
  ThisDevice,
} from "@earendil-works/pi-roam/v1/environments"
import { useThings } from "@earendil-works/pi-roam/v1/web"
import type { RailModel } from "@earendil-works/pi-roam/v1/web/coding"
import {
  type MachinesHold,
  useMachines,
} from "@earendil-works/pi-roam/v1/web/environments"
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions"
import { useCallback, useEffect, useMemo, useState } from "react"
import styles from "./rail.module.css"

type Machine = Extract<MachinesHold, { kind: "ready" }>["rows"][number]
const deviceKind = { kind: ThisDevice }

// Keep one live Places tree, including a single Archive and Things list. Only
// top-level projects are sorted; subprojects stay below their real parent.
export function useMachineGroups(
  model: RailModel,
  ranks: Map<WorkspaceId, number>
) {
  const machines = useMachines(model.root)
  const devices = useThings(model.root, deviceKind)
  const local = devices.kind === "ready" ? devices.rows[0]?.thing : undefined
  const level = model.source.useLevel(model.root, model.rootPath)
  const places =
    level.kind === "ready" ? model.level(level.value).places : undefined
  const names = new Map(places?.map((row) => [row.workspace, row.name]))
  const projects = useMemo(
    () =>
      new Set(
        places
          ?.flatMap((row) =>
            row.kind === "workspace" &&
            row.workspaceKind === Project.name &&
            row.presence.kind === "present"
              ? [row.workspace]
              : []
          )
          .sort(
            (a, b) => (ranks.get(a) ?? Infinity) - (ranks.get(b) ?? Infinity)
          )
      ),
    [places, ranks]
  )
  const [assigned, setAssigned] = useState(new Map<WorkspaceId, MachineId>())
  const report = useCallback((id: WorkspaceId, machine?: MachineId) => {
    setAssigned((prev) => {
      if (prev.get(id) === machine) return prev
      const next = new Map(prev)
      if (machine) next.set(id, machine)
      else next.delete(id)
      return next
    })
  }, [])
  const rows =
    machines.kind === "ready" && machines.rows.length > 1
      ? machines.rows
      : undefined
  const { groups, headers } = useMemo(() => {
    const groups = new Map<WorkspaceId, number>()
    const headers = new Map<WorkspaceId, Machine>()
    const seen = new Set<number>()
    if (rows)
      for (const id of projects) {
        const machine = assigned.get(id) ?? local
        const index = rows.findIndex((row) => row.machine === machine)
        if (index === -1) continue
        groups.set(id, index + 1)
        if (!seen.has(index)) headers.set(id, rows[index]!)
        seen.add(index)
      }
    return { groups, headers }
  }, [rows, projects, assigned, local])
  const readers =
    rows &&
    [...projects].map((id) => (
      <ProjectMachine key={id} id={id} report={report} />
    ))
  return { groups, headers, projects, readers, names }
}

// A project's folder and machine come from the same defaults as StartComposer.
// No per-project defaults holds on the common single-machine setup.
function ProjectMachine({
  id,
  report,
}: {
  id: WorkspaceId
  report: (id: WorkspaceId, machine?: MachineId) => void
}) {
  const facts = useNearestDefaults(id)
  const location = facts.kind === "ready" ? facts.defaults?.location : undefined
  const machine =
    location?.kind === "folder" ? location.location.machine : location?.machine
  useEffect(() => {
    report(id, machine)
    return () => report(id)
  }, [report, id, machine])
  return null
}

export function MachineHead({ machine }: { machine: Machine }) {
  return (
    <span
      className={cn(
        styles.machine,
        "flex items-center gap-2 text-xs font-medium text-sidebar-foreground/70"
      )}
      title={`${machine.name} · ${machine.status}`}
    >
      <ServerIcon className="size-4 shrink-0" aria-hidden="true" />
      <span className="truncate">{machine.name}</span>
      <i
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          machine.status === "ready" ? "bg-success" : "bg-destructive"
        )}
        data-state={machine.status === "ready" ? "online" : "failed"}
        title={machine.status}
      />
    </span>
  )
}
