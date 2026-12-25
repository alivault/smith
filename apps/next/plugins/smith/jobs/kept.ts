import {
  agentTool,
  type Context,
  forbidden,
  type SessionId,
  withTicks,
} from "@earendil-works/pi-roam/v1"
import type {
  Location,
  ConversationKey,
} from "@earendil-works/pi-roam/v1/harness"
import * as terminals from "@earendil-works/pi-roam/v1/terminals"
import { type Agent, chord } from "@earendil-works/pi-roam/v1/worker"
import type {
  HeldThing,
  Holding,
} from "@earendil-works/pi-roam/v1/worker/harness"
import { smith } from "../plugin.ts"

// Staged runtime only. A missing hook is never permission to use another
// shell. The profile's beforeTool hook denies job_start for sandboxed profiles;
// its first check permanently locks the session profile before the task exists.
const wire = Reflect.get(terminals, "SMITH_JOB_TERMINALS")
const switches = ["open", "read", "close"] as const
export function permitted(agent: Pick<Agent, "callable" | "extensions">) {
  return (
    agent.extensions.some(
      (e) => e.name === smith.id("profile") && e.hooks?.length
    ) &&
    switches.every((name) =>
      agent.callable.some(
        (t) => t.name === agentTool(terminals.TerminalToolsKind.name, name)
      )
    )
  )
}
export function terminalEnabled(holding: Holding | null | undefined) {
  const kind = terminals.TerminalToolsKind
  const nearest = holding?.things.get(kind.name)?.at(-1) as
    | HeldThing<typeof kind>
    | undefined
  const use =
    nearest?.kind === kind.name &&
    nearest.granted.has("use") &&
    nearest.ref.state.value.kind === "live"
      ? withTicks(nearest.ref, "use")
      : undefined
  return !!use && switches.every((s) => !use.disabled.value.includes(s))
}
export type Target = {
  terminal: string
  location: Location
  conversation: ConversationKey
}
export type Observation = {
  kind: "running" | "ended" | "gone"
  output: string
  exitCode?: number
}
type Port = {
  start: (args: { command: string }, ctx: Context) => Promise<null>
  status: (args: Record<string, never>, ctx: Context) => Promise<Observation>
  stop: (args: Record<string, never>, ctx: Context) => Promise<null>
}
export type Bridge = <T>(
  target: Target,
  ctx: Context,
  work: (port: Port, call: Context) => Promise<T>
) => Promise<T>
export function nativeBridge(
  session: SessionId,
  allowed: () => boolean
): Bridge | undefined {
  if (!wire) return
  return (target, ctx, work) =>
    chord(async (call) => {
      const port = (await call.get(wire, {
        session,
        terminal: target.terminal,
        conversation: target.conversation,
        ...target.location,
      })) as unknown as Port
      call.abortSignal?.throwIfAborted()
      if (!allowed()) throw forbidden("Job terminal access revoked")
      return work(port, call)
    }, ctx)
}
