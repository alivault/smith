import { sshForward } from "../preview/forwarding.ts"
import {
  type FacetSelf,
  idOf,
  PI_WORKSPACE,
  type WorkspaceId,
} from "@earendil-works/pi-roam/v1"
import { Machine } from "@earendil-works/pi-roam/v1/environments"
import {
  ForwardsOn,
  PortsKind,
  type PortsId,
} from "@earendil-works/pi-roam/v1/ports"
import {
  ActionRow,
  AddThing,
  command,
  ConfirmSheet,
  ErrorLine,
  inEffectOf,
  pageHold,
  RowList,
  RowNote,
  RowSheet,
  useCommand,
  useHeld,
  useLinks,
  useMe,
  useMessageText,
  useThing,
  useThings,
  useWorkspace,
  ValueRow,
} from "@earendil-works/pi-roam/v1/web"
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments"
import { useState } from "react"
import {
  GlobeIcon,
  MonitorIcon,
  PlusIcon,
  ServerIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
} from "../ui/icons.ts"
import { MemoryRows } from "../resources/index.tsx"
import styles from "./machines.module.css"
import { smith } from "../plugin.ts"
import { openPlaceSettings } from "../settings/open.ts"
import {
  canClose,
  closeConfirmed,
  type Device,
  type Request,
} from "./forward.ts"

const labels = smith.messages(
  {
    en: {
      title: "Machines…",
      ports: "Forwarded ports",
      add: "Add machine",
      ssh: "SSH hosts",
      memory: "Memory and resources",
    },
  },
  "machines"
)
const show = {
  id: smith.id("machines"),
  title: labels.message("title"),
  icon: ServerIcon,
  searchTerms: [
    labels.message("ports"),
    labels.message("add"),
    labels.message("ssh"),
    labels.message("memory"),
  ],
}
export function registerMachines(self: FacetSelf) {
  command(self, show)
  pageHold(self, MachineCommand)
  return labels.translations
}
function MachineCommand() {
  const pi = useWorkspace(PI_WORKSPACE, ["info"])
  const info = pi.kind === "ready" ? pi.held.data.info : undefined
  useCommand(
    show,
    info?.present
      ? () =>
          openPlaceSettings({
            workspace: info.workspace,
            view: { category: "machines" },
          })
      : undefined
  )
  return null
}
const settings = { kind: "settings" } as const

/** The Machines page of a place's Settings. */
export function MachinesSettings({
  workspace,
  global,
}: {
  workspace: WorkspaceId
  global: boolean
}) {
  return (
    <div className={styles.body} data-smith-machines="">
      <Inventory workspace={workspace} />
      {global && <MemoryRows />}
    </div>
  )
}
function Inventory({ workspace }: { workspace: WorkspaceId }) {
  const devices = useMachines(workspace)
  const list = useThings(workspace, { kind: PortsKind })
  const row =
    list.kind === "ready" ? inEffectOf(list.rows, PortsKind.name) : undefined
  const ports = row && idOf(PortsKind, row)
  const links = useLinks()
  if (devices.kind === "loading") return <RowNote>Loading machines…</RowNote>
  if (devices.kind === "failed") return <ErrorLine text={devices.error} />
  if (devices.kind === "unavailable")
    return <RowNote>{devices.why || "Machines unavailable."}</RowNote>
  if (!devices.rows.length) return <RowNote>No machines here yet.</RowNote>
  return (
    <>
      {devices.rows.map((device) => (
        <MachineRows
          key={device.machine}
          workspace={workspace}
          device={device}
          ports={ports}
        />
      ))}
      {list.kind === "failed" ? (
        <ErrorLine text={list.error} />
      ) : row ? (
        <RowList>
          <ActionRow
            label="Port forwarding settings"
            Icon={SlidersHorizontalIcon}
            plain
            href={links.href(
              {
                kind: "thing",
                workspace: row.from ?? workspace,
                thing: row.thing,
              },
              settings
            )}
          />
        </RowList>
      ) : (
        <RowNote>
          {list.kind === "loading"
            ? "Checking port forwarding…"
            : "Port forwarding is not available here."}
        </RowNote>
      )}
    </>
  )
}
function MachineRows({
  workspace,
  device,
  ports,
}: {
  workspace: WorkspaceId
  device: Device
  ports: PortsId | undefined
}) {
  const { machine, name, access, status, agentsWork } = device
  const links = useLinks()
  const me = useMe()
  const text = useMessageText()
  const thing = useThing(PortsKind, workspace, ports, [])
  const hold = useHeld(
    ForwardsOn,
    ports ? { workspace, machine, forwards: ports } : undefined,
    ["status", "forwards"]
  )
  const data = hold.kind === "ready" ? hold.held.data : undefined
  const live = {
    device,
    ports,
    owner: me?.kind === "person" && me.owner,
    manage: thing.kind === "ready" ? thing.held.can.manage : undefined,
    status: data?.status,
    rows: data?.forwards.rows ?? [],
  }
  const [request, setRequest] = useState<Request>()
  const rights =
    access === "use" ? "Use" : access === "read" ? "Read only" : "No access"
  function summary() {
    if (!ports) return null
    if (hold.kind === "loading") return "Checking forwarded ports…"
    if (hold.kind === "failed") return hold.error
    if (!data) return "Forward list unavailable"
    if (data.status.kind === "none") return "Port forwarding unsupported"
    if (data.status.kind === "unavailable")
      return text(data.status.problem.message)
    return live.rows.length ? null : "No forwarded ports"
  }
  const note = summary()
  return (
    <section className={styles.machine}>
      <RowList data={{ "data-smith-machine": machine }}>
        <ValueRow
          label={name}
          Icon={MonitorIcon}
          data={{ "data-smith-machine-state": status }}
          value={status === "ready" ? "Ready" : "Unavailable"}
          description={`${rights} · ${agentsWork ? "Agents can work" : "No agent work"}`}
          href={links.href(
            { kind: "thing", workspace, thing: machine },
            settings
          )}
        />
        {live.rows.map((row) => (
          <ValueRow
            key={row.forward}
            Icon={GlobeIcon}
            data={{ "data-smith-forward": "" }}
            label={`Port ${row.port}${row.name ? ` · ${row.name}` : ""}`}
            description={`${sshForward(row) ? "Localhost over SSH" : row.public ? "Public" : "Private"} · ${row.opened?.kind === "agent" ? "Opened by agent" : row.opened?.kind === "person" ? "Opened by person" : "External"}`}
            {...(ports && canClose(live)
              ? {
                  value: "Close…",
                  onChoose: () => setRequest({ machine, ports, row }),
                }
              : {})}
          />
        ))}
      </RowList>
      {note && <p className={styles.note}>{note}</p>}
      {request && (
        <ConfirmSheet
          title={`Close forward on port ${request.row.port}?`}
          text={
            <>
              This removes the {request.row.public ? "public" : "private"}{" "}
              forward on <strong>{name}</strong> for everyone using it. The
              program stays running.
            </>
          }
          act="Close forward"
          onConfirm={(ctx) => closeConfirmed(request, live, ctx)}
          onClose={() => setRequest(undefined)}
        />
      )}
    </section>
  )
}
