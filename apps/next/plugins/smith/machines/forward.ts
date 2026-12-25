import type { Context, Static } from "@earendil-works/pi-roam/v1"
import type { MachineRow } from "@earendil-works/pi-roam/v1/environments"
import type {
  Forward,
  ForwardStatus,
  PortsId,
} from "@earendil-works/pi-roam/v1/ports"

export type Device = Static<typeof MachineRow>
export type Request = {
  machine: Device["machine"]
  ports: PortsId
  row: Forward
}
type Live = {
  device: Device
  ports: PortsId | undefined
  owner: boolean
  status: ForwardStatus | undefined
  rows: readonly Forward[]
  manage:
    | {
        close: (
          args: { machine: Device["machine"]; forward: Forward["forward"] },
          ctx: Context
        ) => Promise<unknown>
      }
    | undefined
}

export function canClose(live: Live) {
  return (
    !!live.ports &&
    live.owner &&
    !!live.manage &&
    live.device.status === "ready" &&
    live.device.access === "use" &&
    live.status?.kind === "ready"
  )
}

// A reused port or changed override isn't the thing the person confirmed.
// Pass the original exact machine + carrier ID to the native method, which
// checks Manage, ownership and machine Use again on the server.
export async function closeConfirmed(
  request: Request,
  live: Live,
  ctx: Context
) {
  ctx.abortSignal?.throwIfAborted()
  const { machine, ports, row } = request
  const now = live.rows.find((item) => item.forward === row.forward)
  if (
    !live.manage ||
    !canClose(live) ||
    machine !== live.device.machine ||
    ports !== live.ports ||
    !now ||
    now.port !== row.port ||
    now.public !== row.public ||
    now.name !== row.name
  )
    throw new Error(
      "Forward or access changed. Check the machine and try again."
    )
  await live.manage.close({ machine, forward: row.forward }, ctx)
}
