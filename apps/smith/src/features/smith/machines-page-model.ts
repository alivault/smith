/**
 * The pure part of the Machines page (`machines-page.tsx`): the order of the
 * machines, when one needs the user, and the words for its numbers.
 */
import type { ForwardsList } from "@/features/smith/forwarded-ports"
import type { MachineInfo } from "@/features/smith/machine-store"
import { problemText } from "@/features/smith/machine-setup"
import {
  canUpdateMachine,
  type UpdatableMachineInfo,
} from "@/features/smith/machine-update"
import { LOCAL_MACHINE_ID } from "@/lib/smith/machine"

/** The answer of `/api/system/resources` (server: `system-resources.ts`). */
export type SystemResources = {
  platform: string
  arch: string
  system: string
  cpu?: { load: number; cores: number }
  memory: { total: number; available: number }
  disk?: { total: number; free: number }
  uptime: number
  smith?: { memory: number; jobs: number }
}

/** A server without this feature gives no numbers. */
export const SYSTEM_RESOURCES_FEATURE = "system-resources"

/** The hub first, then the others in the order of the sidebar. */
export function pageMachines<T extends { id: string }>(
  machines: ReadonlyArray<T>
) {
  return [
    ...machines.filter((machine) => machine.id === LOCAL_MACHINE_ID),
    ...machines.filter((machine) => machine.id !== LOCAL_MACHINE_ID),
  ]
}

/**
 * The order after two machines change places. The others, such as the hub
 * between them in the sidebar, keep their places.
 */
export function swapInOrder(
  order: ReadonlyArray<string>,
  left: string,
  right: string
) {
  return order.map((id) => (id === left ? right : id === right ? left : id))
}

/** The last update failed, and nothing updated the machine since then. */
export function updateFailed(
  machine: UpdatableMachineInfo,
  hub: string | undefined
) {
  return machine.update?.state === "failed" && canUpdateMachine(machine, hub)
}

/**
 * The machine should be connected and is not, or its update failed. A new
 * try keeps the problem, so the mark does not blink; the first connection
 * after a start has no problem yet.
 */
export function machineNeedsAttention(
  machine: UpdatableMachineInfo & Pick<MachineInfo, "state" | "problem">,
  hub: string | undefined
) {
  if (!machine.enabled || machine.update?.state === "updating") return false
  return (
    updateFailed(machine, hub) ||
    machine.state === "offline" ||
    machine.state === "attention" ||
    (machine.state === "connecting" && machine.problem !== undefined)
  )
}

/** What SSH says about a computer that it cannot reach, in plain words. */
const PLAIN_REASONS: ReadonlyArray<[RegExp, (host: string) => string]> = [
  [
    /could not resolve hostname|name or service not known|nodename nor servname/i,
    (host) => `The network does not know the name ${host}.`,
  ],
  [
    /connection refused/i,
    () => "The computer is there, but it does not accept SSH.",
  ],
  [
    /timed out|no route to host|host is down|network is unreachable|did not answer|does not answer/i,
    () => "The computer does not answer. It can be asleep or off the network.",
  ],
  [
    /connection .*(closed|reset)|broken pipe|event stream failed/i,
    () => "The connection broke.",
  ],
]

/** The host of an SSH target, as `workbox` of `ali@workbox:22`. */
function hostOf(target: string) {
  return target.replace(/^ssh:\/\//, "").replace(/^[^@]*@|:\d+\/?$/g, "")
}

/**
 * Why a machine is not connected: a sentence, and the raw text behind it
 * when the sentence does not say all of it.
 */
export function machineReason(
  machine: Pick<MachineInfo, "problem" | "target">
): { text: string; raw?: string } | undefined {
  const problem = machine.problem
  if (!problem) return undefined
  const plain =
    problem.kind === "error"
      ? PLAIN_REASONS.find(([pattern]) => pattern.test(problem.message))?.[1](
          hostOf(machine.target)
        )
      : undefined
  const text = plain ?? problemText(problem.message)
  const raw = [
    ...new Set([
      ...(plain ? [problem.message] : []),
      ...(problem.detail ? [problem.detail.trim()] : []),
    ]),
  ].filter((part) => part && part !== text)
  // SSH often repeats its last line in the message.
  const lines = raw.filter(
    (part) => !raw.some((other) => other !== part && other.includes(part))
  )
  return { text, ...(lines.length ? { raw: lines.join("\n") } : {}) }
}

/** "12 min", "3 h", or "5 d": how long something lasts. */
export function durationText(ms: number) {
  const minutes = Math.floor(Math.max(0, ms) / 60_000)
  if (minutes < 1) return "less than 1 min"
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours} h`
  return `${Math.floor(hours / 24)} d`
}

const GB = 1024 ** 3

/** "18", "1.4": gigabytes, exact enough to compare. */
function gigabytes(bytes: number) {
  const value = bytes / GB
  return value >= 10 ? String(Math.round(value)) : value.toFixed(1)
}

function sizeText(bytes: number) {
  if (bytes >= 1000 * GB) return `${(bytes / GB / 1024).toFixed(1)} TB`
  if (bytes >= GB) return `${gigabytes(bytes)} GB`
  return `${Math.round(bytes / 1024 ** 2)} MB`
}

export type ResourceValue = {
  id: "cpu" | "memory" | "disk" | "uptime" | "smith"
  label: string
  text: string
  /** The used part, 0 to 1, for a thin bar. */
  used?: number
  /** It needs a look: little free disk or memory. */
  low?: boolean
  /** More words, for the tooltip. */
  title?: string
}

const LOW_DISK = 0.1
const LOW_MEMORY = 0.05

/** The numbers of a machine. A number that its server did not send is out. */
export function resourceValues(
  resources: SystemResources
): Array<ResourceValue> {
  const { cpu, memory, disk, uptime, smith } = resources
  const jobs = smith?.jobs ?? 0
  return [
    ...(cpu
      ? [
          {
            id: "cpu" as const,
            label: "CPU",
            text: `${Math.round(cpu.load * 100)}%`,
            title: `${cpu.cores} cores`,
          },
        ]
      : []),
    {
      id: "memory",
      label: "Memory",
      text: `${gigabytes(memory.total - memory.available)} of ${gigabytes(memory.total)} GB`,
      used: 1 - memory.available / memory.total,
      low: memory.available / memory.total < LOW_MEMORY,
      title: `${sizeText(memory.available)} available`,
    },
    ...(disk
      ? [
          {
            id: "disk" as const,
            label: "Disk",
            text: `${sizeText(disk.free)} free`,
            used: 1 - disk.free / disk.total,
            low: disk.free / disk.total < LOW_DISK,
            title: `${sizeText(disk.free)} of ${sizeText(disk.total)} free`,
          },
        ]
      : []),
    { id: "uptime", label: "Up", text: durationText(uptime * 1000) },
    ...(smith
      ? [
          {
            id: "smith" as const,
            label: "Smith uses",
            text: `${sizeText(smith.memory)}${jobs ? `, ${jobs} ${jobs === 1 ? "job" : "jobs"}` : ""}`,
            title:
              "The memory of the server, its terminals, its browser, and all jobs",
          },
        ]
      : []),
  ]
}

/**
 * The forwarded ports of one machine: the ones of its dev servers. A port of
 * a machine that is not in the list any more shows at the hub.
 */
export function forwardsOfMachine(
  list: ForwardsList,
  machineId: string,
  machineIds: ReadonlyArray<string>
): ForwardsList {
  const here = (target: string) =>
    target === machineId ||
    (machineId === LOCAL_MACHINE_ID && !machineIds.includes(target))
  return {
    reverse: list.reverse.filter((row) => here(row.targetId)),
    helper: list.helper.filter((row) => here(row.machineId)),
  }
}
