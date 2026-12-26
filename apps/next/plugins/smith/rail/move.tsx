import type { WorkspaceId } from "@earendil-works/pi-roam/v1"
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions"
import {
  MoveDialog,
  useAction,
  useLocate,
} from "@earendil-works/pi-roam/v1/web"
import { useMove, useMoveRead } from "@earendil-works/pi-roam/v1/web/kit"
import { useEffect, useEffectEvent, useMemo, useRef } from "react"
import { toast } from "../ui/toast.tsx"

export type AgentMove = { agent: WorkspaceId; to: WorkspaceId }

/** Moves an agent dropped on a project, as Move in Roam's dialog does. */
export function MoveAgent({
  agent,
  to,
  onDone,
}: AgentMove & { onDone: () => void }) {
  const located = useLocate({ kind: "workspace", workspace: agent })
  const parent =
    located.kind === "ready" &&
    located.placement === "workspace" &&
    located.row.kind === SessionWorkspace.name
      ? located.path.at(-2)?.workspace
      : undefined
  const nowhere =
    parent === to || (located.kind !== "loading" && parent === undefined)
  const done = useEffectEvent(onDone)
  useEffect(() => {
    if (nowhere) done()
  }, [nowhere])
  return parent === undefined || nowhere ? null : (
    <Move agent={agent} to={to} parent={parent} onDone={onDone} />
  )
}

function Move({
  agent,
  to,
  parent: first,
  onDone,
}: AgentMove & { parent: WorkspaceId; onDone: () => void }) {
  // Where it was: its place changes while the folder still follows.
  const parent = useRef(first).current
  const target = useMemo(
    () =>
      ({
        moving: "workspace",
        parent,
        workspace: agent,
        kind: SessionWorkspace.name,
      }) as const,
    [parent, agent]
  )
  const mover = useMove(target)
  const read = useMoveRead(target, to)
  const action = useAction(mover.owner)
  const began = useRef(false)
  const move = useEffectEvent(async () => {
    if (read.kind !== "ready" || began.current) return
    began.current = true
    const { offers } = read
    const result = await action.run(async (ctx) => {
      await mover.move(to, ctx)
      // It works in the project's folder from its next step on.
      for (const offer of offers) if (offer.byDefault) await offer.run(ctx)
    })
    if (result.kind !== "done")
      toast.error("Could not move the agent", {
        description: "error" in result ? String(result.error) : undefined,
      })
    onDone()
  })
  const fail = useEffectEvent((why: string | undefined) => {
    toast.error("Could not move the agent", { description: why })
    onDone()
  })
  const free = read.kind === "ready" && read.takesNothing
  const refused =
    read.kind === "failed"
      ? read.error
      : read.kind === "unavailable"
        ? (read.why ?? "You may not move it there.")
        : undefined
  useEffect(() => {
    if (free) void move()
  }, [free])
  useEffect(() => {
    if (refused !== undefined && !began.current) fail(refused)
  }, [refused])
  // Someone would lose access, or the agent a tool: the dialog says so first.
  return read.kind === "ready" && !read.takesNothing && !began.current ? (
    <MoveDialog
      moving="workspace"
      workspace={agent}
      parent={parent}
      kind={SessionWorkspace.name}
      onClose={onDone}
    />
  ) : null
}
