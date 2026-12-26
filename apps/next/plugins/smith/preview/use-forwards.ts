import { SshHost } from "@earendil-works/pi-roam/v1/ssh"
import { idOf } from "@earendil-works/pi-roam/v1"
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments"
import { ForwardsOn, PortsKind } from "@earendil-works/pi-roam/v1/ports"
import {
  inEffectOf,
  useHeld,
  useLinks,
  useMe,
  useMessageText,
  useThing,
  useThings,
} from "@earendil-works/pi-roam/v1/web"
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments"
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions"
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript"
import { defaultSource, localSmith } from "./forwarding.ts"

export function useForwards({
  session,
  conversation,
}: SidePartProps<undefined>) {
  const where = useConversationLocation(session, conversation)
  const device = useThings(session, { kind: ThisDevice })
  const machines = useMachines(session)
  const machine = where.kind === "ready" ? where.chosen?.machine : undefined
  const hosts = useThings(session, { kind: SshHost })
  const ssh =
    hosts.kind === "ready" && hosts.rows.some((row) => row.thing === machine)
  const target =
    machines.kind === "ready"
      ? machines.rows.find((item) => item.machine === machine)
      : undefined
  const localId = device.kind === "ready" ? device.rows[0]?.thing : undefined
  const list = useThings(session, { kind: PortsKind })
  const row =
    list.kind === "ready" ? inEffectOf(list.rows, PortsKind.name) : undefined
  const forwards = row && idOf(PortsKind, row)
  const params =
    machine && forwards ? { workspace: session, machine, forwards } : undefined
  const hold = useHeld(ForwardsOn, params, ["forwards", "status"])
  const ports = useThing(PortsKind, session, forwards, [])
  const me = useMe()
  const text = useMessageText()
  const links = useLinks()
  const manage =
    me?.kind === "person" &&
    me.owner &&
    target?.access === "use" &&
    ports.kind === "ready"
      ? ports.held.can.manage
      : undefined
  const settings = row
    ? links.href(
        { kind: "thing", workspace: row.from ?? session, thing: row.thing },
        { kind: "settings" }
      )
    : undefined
  const data = hold.kind === "ready" ? hold.held.data : undefined
  function unavailable() {
    if (ssh && !localSmith(window.location.origin))
      return "SSH forwards open on Smith’s computer. Use Smith at localhost there."
    if (!machine) return "Session machine unavailable."
    if (list.kind === "loading" || (params && hold.kind === "loading"))
      return "Checking port forwarding…"
    if (hold.kind === "failed") return hold.error
    if (!data) return "Port forwards are not available to you on this machine."
    if (data.status.kind === "none")
      return "This machine does not support port forwarding."
    if (data.status.kind === "unavailable")
      return text(data.status.problem.message)
  }
  return {
    machine,
    // Where Smith's own Chrome runs.
    live:
      me?.kind === "person" &&
      me.owner &&
      target?.access === "use" &&
      machine === localId,
    ssh,
    name: target?.name ?? "Session machine",
    manage,
    settings,
    unavailable: unavailable(),
    rows: data?.forwards.rows ?? [],
    initial:
      where.kind === "ready"
        ? defaultSource(machine, localId)
        : ("machine" as const),
    loading:
      hosts.kind === "loading" ||
      where.kind === "loading" ||
      machines.kind === "loading" ||
      (!!machine && device.kind === "loading"),
  }
}
