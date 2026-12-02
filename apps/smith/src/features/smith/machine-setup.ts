/**
 * Machine setup from the web: the jobs of the hub (see the server's
 * `machines/setup-jobs.ts`), and what the setup dialog shows of them.
 */
import type { MachineInfo } from "@/features/smith/machine-store"
import type { TailscaleDevice } from "@/lib/smith/api"

export type SetupStepId =
  | "ssh"
  | "node"
  | "smith"
  | "install"
  | "start"
  | "connect"

export type SetupStepState =
  | "pending"
  | "running"
  | "done"
  | "skipped"
  | "failed"

export type SetupPrompt =
  | {
      id: string
      kind: "host-key"
      text: string
      host: string
      port: number
      keyType: string
      fingerprint: string
    }
  | {
      id: string
      kind: "install" | "update"
      text: string
      version: string
      installed?: string
    }

export type SetupJob = {
  id: string
  kind: "add" | "repair"
  machineId: string
  label: string
  target: string
  dataDir: string | null
  state: "running" | "waiting" | "done" | "failed"
  steps: Array<{ id: SetupStepId; state: SetupStepState; detail?: string }>
  prompt?: SetupPrompt
  /**
   * While the job runs: SSH waits for a Tailscale SSH check. The job
   * continues by itself after the approval at `url`.
   */
  approval?: {
    reason: "tailscale-check" | (string & {})
    message: string
    url?: string
  }
  error?: {
    message: string
    detail?: string
    needsTerminal?: boolean
    /** `tailscale-check`: nobody approved the Tailscale SSH check in time. */
    reason?: "tailscale-check" | (string & {})
    url?: string
    canceled?: boolean
  }
  added?: boolean
  log: Array<string>
  startedAt: number
  endedAt?: number
}

const STEP_LABELS: Record<
  SetupStepId,
  { running: string; done: string; pending: string; skipped?: string }
> = {
  ssh: {
    pending: "Connect with SSH",
    running: "Connecting with SSH…",
    done: "Connected with SSH",
  },
  node: {
    pending: "Find Node.js",
    running: "Looking for Node.js…",
    done: "Node.js found",
  },
  smith: {
    pending: "Find Smith",
    running: "Looking for Smith…",
    done: "Smith on the machine",
    skipped: "Smith needs an install",
  },
  install: {
    pending: "Install Smith",
    running: "Installing Smith…",
    done: "Smith installed",
  },
  start: {
    pending: "Start Smith",
    running: "Starting Smith…",
    done: "Smith runs",
  },
  connect: {
    pending: "Connect the hub",
    running: "Connecting the hub…",
    done: "Connected",
  },
}

export type SetupStepRow = {
  id: SetupStepId
  state: SetupStepState
  label: string
  detail?: string
}

/**
 * The rows of the step list. The install step shows only when the setup
 * installs or updates Smith.
 */
export function setupStepRows(job: SetupJob): Array<SetupStepRow> {
  return job.steps
    .filter(
      (step) =>
        step.id !== "install" ||
        step.state === "running" ||
        step.state === "done" ||
        step.state === "failed"
    )
    .map((step) => {
      const labels = STEP_LABELS[step.id]
      const label =
        step.state === "running"
          ? labels.running
          : step.state === "done"
            ? labels.done
            : step.state === "skipped"
              ? (labels.skipped ?? labels.pending)
              : labels.pending
      return {
        id: step.id,
        state: step.state,
        label,
        ...(step.detail ? { detail: step.detail } : {}),
      }
    })
}

/** The short name of a host key type: `ssh-ed25519` gives `ED25519`. */
export function keyTypeLabel(keyType: string) {
  if (/ed25519/i.test(keyType)) return "ED25519"
  if (/ecdsa/i.test(keyType)) return "ECDSA"
  if (/rsa/i.test(keyType)) return "RSA"
  return keyType.toUpperCase()
}

/** The title and the button of a prompt. */
export function promptTitle(prompt: SetupPrompt, label: string) {
  if (prompt.kind === "host-key")
    return {
      title: `Trust the host key of ${prompt.host}?`,
      confirm: "Trust",
    }
  if (prompt.kind === "update")
    return {
      title: `Update Smith on ${label} to ${prompt.version}?`,
      confirm: "Update",
    }
  return {
    title: `Install Smith ${prompt.version} on ${label}?`,
    confirm: "Install",
  }
}

/** A short label from an SSH target: `ali@workbox.ts.net:22` gives `workbox`. */
export function labelFromTarget(target: string) {
  const host = targetHost(target)
  if (/^[\d.]+$/.test(host) || host.includes(":")) return host
  return host.split(".")[0] || host
}

/** The host of an SSH target, without user, port, and brackets. */
function targetHost(target: string) {
  return target
    .trim()
    .replace(/^ssh:\/\//, "")
    .replace(/^[^@]*@/, "")
    .replace(/:\d+\/?$/, "")
    .replace(/^\[|\]$/g, "")
}

/** Phones and tablets: they cannot run Smith over SSH. */
function isMobileOs(os: string) {
  return /^(ios|ipados|android)$/i.test(os.trim())
}

/**
 * The tailnet devices that the Add Machine dialog offers: online, not a
 * phone or tablet, not this machine, and not a machine of Smith yet.
 */
export function tailnetCandidates(
  devices: Array<TailscaleDevice>,
  selfDnsName: string | undefined,
  machines: Array<Pick<MachineInfo, "target">>
) {
  const known = new Set(
    machines.map((machine) => targetHost(machine.target).toLowerCase())
  )
  const self = selfDnsName?.toLowerCase()
  return devices.filter(
    (device) =>
      device.online &&
      !isMobileOs(device.os) &&
      (!self || device.dnsName.toLowerCase() !== self) &&
      ![device.name, device.dnsName, ...device.ips].some(
        (host) => host && known.has(host.toLowerCase())
      )
  )
}

/** The SSH target for a tailnet device: keeps the `user@` of the current. */
export function tailnetTarget(current: string, name: string) {
  const user = /^(?:ssh:\/\/)?([^@\s/]+)@/.exec(current.trim())?.[1]
  return user ? `${user}@${name}` : name
}

/** Why an SSH target is not good, or undefined when it is. */
export function targetProblem(target: string) {
  const value = target.trim()
  if (!value) return "Enter an SSH target."
  if (value.startsWith("-") || /\s/.test(value))
    return "An SSH target has no spaces and does not start with a dash."
  return undefined
}

/**
 * A problem message without the terminal command at its end: the web shows
 * a Repair button in its place.
 */
export function problemText(message: string) {
  // An older hub shows the raw lines of a Tailscale SSH check.
  if (isTailscaleCheckText(message)) return "Tailscale SSH needs approval."
  return message.replace(/\s*Run: smith machine \S+ \S+\.?$/, "").trim()
}

function isTailscaleCheckText(text: string) {
  return (
    /tailscale ssh requires an additional check/i.test(text) ||
    /to authenticate, visit:\s*https:\/\/login\.tailscale\.com\//i.test(text)
  )
}

type ProblemLike = {
  reason?: string
  message?: string
  detail?: string
  url?: string
}

/**
 * The approval of a Tailscale SSH check that a problem waits for, with the
 * URL that approves it. Undefined for other problems. Also reads the raw
 * lines of an older hub, which did not set `reason`.
 */
export function tailscaleApproval(
  problem: ProblemLike | undefined
): { url?: string } | undefined {
  if (!problem) return undefined
  if (
    problem.reason !== "tailscale-check" &&
    !isTailscaleCheckText(`${problem.message ?? ""}\n${problem.detail ?? ""}`)
  )
    return undefined
  const url =
    problem.url ??
    /https:\/\/login\.tailscale\.com\/\S+/i
      .exec(`${problem.message ?? ""}\n${problem.detail ?? ""}`)?.[0]
      ?.replace(/[).,]+$/, "")
  return url ? { url } : {}
}

/** The machine waits for the approval of a Tailscale SSH check. */
export function machineNeedsApproval(machine: MachineInfo) {
  if (machine.state === "online" || machine.state === "disabled")
    return undefined
  return tailscaleApproval(machine.problem)
}

/**
 * Whether the web can repair the connection of a machine: the problems
 * that the CLI fixes with `smith machine reconnect` (sign-in, a stopped
 * Smith, a missing Smith).
 */
export function canRepairMachine(machine: MachineInfo) {
  if (machine.id === "local" || !machine.enabled) return false
  // Approve in Tailscale and Try Again fix it. A repair would start
  // another SSH connection that needs another approval.
  if (machineNeedsApproval(machine)?.url) return false
  const kind = machine.problem?.kind
  return (
    machine.state === "attention" &&
    (kind === "auth" || kind === "stopped" || kind === "setup")
  )
}
