import { randomBytes } from "node:crypto"
import {
  BACKGROUND_CONTEXT,
  contribute,
  invalid,
  type FacetHost,
  type FollowObserver,
  type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1"
import type { MachineId } from "@earendil-works/pi-roam/v1/environments"
import { SshHost } from "@earendil-works/pi-roam/v1/ssh"
import type {
  Forward,
  ForwardId,
  MachineForwards,
} from "@earendil-works/pi-roam/v1/ports"
import { MachineConnections } from "@earendil-works/pi-roam/v1/server/environments"
import {
  ForwardCarriers,
  type ForwardCarrier,
} from "@earendil-works/pi-roam/v1/server/ports"
import { smith } from "../plugin.ts"
import { tunnelWords } from "./words.ts"
import { listen, devPort, type Tunnel } from "./tunnel.ts"

function refuse(why: string): never {
  throw invalid("args", why, { message: tunnelWords.message("refused", why) })
}
// Roam's PortsKind checks Manage, owner and machine Use for each person
// operation. Never let an agent open a listener on the owner's computer.
export function serveSSH(host: FacetHost<PiRoamPrincipal>) {
  contribute(host, smith.id("ssh-forwards"), (self) => {
    const machines = self.registry(MachineConnections)
    const live = new Map<
      ForwardId,
      { machine: MachineId; row: Forward; close: () => void }
    >()
    const observers = new Map<MachineId, Set<FollowObserver<unknown>>>()
    const read = (machine: MachineId): MachineForwards => ({
      status: { kind: "ready" },
      forwards: [...live.values()]
        .filter((item) => item.machine === machine)
        .map((item) => item.row),
    })
    function publish(machine: MachineId) {
      const value = read(machine)
      for (const observer of observers.get(machine) ?? [])
        observer.advance(
          { kind: "value", value, ops: [["r", value]], retired: false },
          BACKGROUND_CONTEXT
        )
    }
    let stopped = false
    self.open(
      async () => live,
      async () => {
        stopped = true
        for (const item of live.values()) item.close()
      }
    )
    const carrier: ForwardCarrier = {
      kind: SshHost.name,
      read: async (machine) => read(machine),
      follow: async (machine, observer) => {
        const set = observers.get(machine) ?? new Set()
        observers.set(machine, set)
        set.add(observer)
        return {
          value: read(machine),
          detach: () => {
            set.delete(observer)
            if (!set.size) observers.delete(machine)
          },
        }
      },
      open: async (machine, { port, public: shared, opened, name }, ctx) => {
        if (shared || opened.kind !== "person")
          refuse("Only the owner can forward SSH ports, to this computer only.")
        if (!devPort(port))
          refuse("Choose a development port, not a reserved service port.")
        const host = (await machines.value.reach(
          machine,
          SshHost.name,
          ctx
        )) as { smithTunnel?: Tunnel } | undefined
        const tunnel = host?.smithTunnel
        if (!tunnel || stopped) refuse("The SSH host is unavailable.")
        const existing = [...live.values()].find(
          (item) => item.machine === machine && item.row.port === port
        )
        if (existing) {
          if (name !== undefined) {
            existing.row = { ...existing.row, name }
            publish(machine)
          }
          return existing.row
        }
        if (live.size >= 16) refuse("Close an SSH forward first.")
        const forward = ("ssh" + randomBytes(10).toString("hex")) as ForwardId
        // A localhost address is meaningful only in a local Browser pane. Never
        // advertise it as an owner URL that works on other devices.
        const row: Forward = {
          forward,
          port,
          name: name ?? "",
          opened,
          public: false,
          url: null,
          publicUrl: null,
        }
        const close = await listen(port, tunnel, () => {
          if (live.delete(forward)) publish(machine)
        }).catch(() =>
          refuse(
            `Could not listen on port ${port}. Check whether it is already in use on Smith’s computer.`
          )
        )
        if (
          stopped ||
          tunnel.signal.aborted ||
          ctx.abortSignal?.aborted ||
          live.size >= 16
        ) {
          close()
          refuse("Could not keep this SSH forward open.")
        }
        live.set(forward, { machine, row, close })
        publish(machine)
        return row
      },
      close: async (machine, id) => {
        const item = live.get(id)
        if (item?.machine === machine) item.close()
      },
      setPublic: async () => refuse("SSH forwards are localhost only."),
    }
    self.contribute(ForwardCarriers, [carrier])
  })
}
