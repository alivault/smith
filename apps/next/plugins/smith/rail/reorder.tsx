import type { WorkspaceId } from "@earendil-works/pi-roam/v1"
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web"
import {
  type DragEvent,
  type KeyboardEvent,
  useMemo,
  useRef,
  useState,
} from "react"
import { Button } from "../ui/button.tsx"
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronsUpDownIcon,
  CheckIcon,
} from "../ui/icons.ts"
import { TitleTooltip } from "../ui/tooltip.tsx"
import { ProjectOrder } from "./order.ts"
import { MachineHead, type useMachineGroups } from "./machines.tsx"
import type { AgentMove } from "./move.tsx"

export function useOrder() {
  const hold = useHeld(ProjectOrder, {}, ["order"])
  const held = hold.kind === "ready" ? hold.held : undefined
  const ids = held?.data.order.ids
  const ranks = useMemo(() => new Map(ids?.map((id, i) => [id, i])), [ids])
  const action = useAction(held)
  return {
    ranks,
    save: held
      ? (next: WorkspaceId[]) =>
          action.run((ctx) => held.plain.save({ ids: next }, ctx))
      : undefined,
    action,
  }
}

export function useReorder(
  { groups, headers, projects, names }: ReturnType<typeof useMachineGroups>,
  { save, action }: ReturnType<typeof useOrder>,
  filtering: boolean,
  /** An agent was dropped on a project. */
  moveAgent: (move: AgentMove) => void
) {
  const [editing, setEditing] = useState(false)
  const ids = [...projects].sort(
    (a, b) => (groups.get(a) ?? 0) - (groups.get(b) ?? 0)
  )
  const enabled = !!save && !filtering && ids.length > 1
  const active = enabled && editing
  function can(from: WorkspaceId, to: WorkspaceId | undefined) {
    return !!to && from !== to && groups.get(from) === groups.get(to)
  }
  function move(from: WorkspaceId, to: WorkspaceId) {
    if (!enabled || action.pending || !can(from, to)) return
    const next = ids.filter((id) => id !== from)
    next.splice(ids.indexOf(to), 0, from)
    void save?.(next)
  }
  // Let Roam continue to supply the mention when dragging out of the rail.
  const drag = useRef<WorkspaceId | undefined>(undefined)
  const [target, setTarget] = useState<WorkspaceId>()
  const agent = useRef<{ id: WorkspaceId; from: WorkspaceId | undefined }>(
    undefined
  )
  const [into, setInto] = useState<WorkspaceId>()
  /** The project whose row, or an agent in it, is under the pointer. */
  function projectAt(event: DragEvent) {
    const own = row(event)
    if (own) return own
    let level = (event.target as Element).closest<HTMLElement>(
      "[data-coding-level]"
    )
    while (level) {
      const id = level.dataset.codingLevel as WorkspaceId
      if (projects.has(id)) return id
      level =
        level.parentElement?.closest<HTMLElement>("[data-coding-level]") ?? null
    }
  }
  function agentAt(event: DragEvent) {
    const link = (event.target as Element).closest<HTMLElement>(
      "[data-coding-row]"
    )
    const id = link?.dataset.codingRow as WorkspaceId | undefined
    return id &&
      link?.closest(
        "[data-coding-item-of=session], [data-coding-pinned-item]"
      ) &&
      !projects.has(id)
      ? {
          id,
          from: link.closest("[data-coding-pinned-item]")
            ? undefined
            : projectAt(event),
        }
      : undefined
  }
  function row(event: DragEvent) {
    const id = (event.target as Element).closest<HTMLElement>(
      "[data-coding-row]"
    )?.dataset.codingRow as WorkspaceId | undefined
    return id && projects.has(id) ? id : undefined
  }
  function end() {
    drag.current = undefined
    agent.current = undefined
    setTarget(undefined)
    setInto(undefined)
  }
  const events = {
    onDragStart(event: DragEvent) {
      drag.current = enabled ? row(event) : undefined
      agent.current = agentAt(event)
    },
    onDragOver(event: DragEvent) {
      if (agent.current) {
        const to = projectAt(event)
        const goes = to !== undefined && to !== agent.current.from
        if (goes) event.preventDefault()
        setInto(goes ? to : undefined)
        return
      }
      const to = row(event)
      if (!drag.current || !can(drag.current, to)) {
        setTarget(undefined)
        return
      }
      event.preventDefault()
      setTarget(to)
    },
    onDragLeave() {
      setTarget(undefined)
      setInto(undefined)
    },
    onDragEnd: end,
    /** Without a mouse: Option and an arrow key on a project. */
    onKeyDown(event: KeyboardEvent) {
      const step = { ArrowUp: -1, ArrowDown: 1 }[event.key]
      const target = event.target as HTMLElement
      const id = target.dataset.codingRow as WorkspaceId | undefined
      if (!step || !event.altKey || !id || !projects.has(id)) return
      event.preventDefault()
      const to = ids[ids.indexOf(id) + step]
      if (to) move(id, to)
    },
    onDrop(event: DragEvent) {
      if (agent.current) {
        const { id, from } = agent.current
        const to = projectAt(event)
        if (to && to !== from) {
          event.preventDefault()
          moveAgent({ agent: id, to })
        }
        return end()
      }
      const to = row(event)
      if (drag.current && to) {
        event.preventDefault()
        move(drag.current, to)
      }
      end()
    },
  }
  const title = active ? "Done reordering" : "Reorder projects"
  const toggle = enabled && (
    <TitleTooltip title={title}>
      <Button
        variant="ghost"
        size="icon"
        aria-label={title}
        aria-pressed={active}
        // With a mouse, a project is dragged. A finger can't do that.
        className="[@media(hover:hover)_and_(min-width:48rem)]:hidden"
        onClick={() => setEditing(!active)}
      >
        {active ? <CheckIcon /> : <ChevronsUpDownIcon />}
      </Button>
    </TitleTooltip>
  )
  const list = active && (
    <div role="group" aria-label="Project order">
      {ids.map((id, i) => {
        const machine = headers.get(id)
        const name = names.get(id)
        return (
          <div key={id}>
            {machine && (
              <div className="relative mt-8">
                <MachineHead machine={machine} />
              </div>
            )}
            <div className="flex items-center gap-1 py-1 ps-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{name}</span>
              {([-1, 1] as const).map((delta) => {
                const to = ids[i + delta]
                return (
                  <Button
                    key={delta}
                    size="icon"
                    variant="ghost"
                    aria-label={`Move ${name} ${delta === 1 ? "down" : "up"}`}
                    disabled={action.pending || !can(id, to)}
                    onClick={() => to && move(id, to)}
                  >
                    {delta === 1 ? <ArrowDownIcon /> : <ArrowUpIcon />}
                  </Button>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
  return {
    events,
    toggle,
    list,
    error: action.error,
    target,
    into,
    after:
      !!target &&
      !!drag.current &&
      ids.indexOf(target) > ids.indexOf(drag.current),
  }
}
