// What uses memory on this device for Smith, from the system's process list.
export type Part = {
  kind: "server" | "agents" | "jobs" | "browsers"
  bytes: number
  processes: number
}
export type Memory = { total: number; available: number; parts: Part[] }

type Row = { pid: number; parent: number; bytes: number; args: string }

/** `ps -axo pid=,ppid=,rss=,args=` */
export function processes(output: string) {
  const rows = new Map<number, Row>()
  for (const line of output.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line)
    if (!match) continue
    const pid = Number(match[1])
    rows.set(pid, {
      pid,
      parent: Number(match[2]),
      bytes: Number(match[3]) * 1024,
      args: match[4]!,
    })
  }
  return rows
}

const browser =
  /headless[_ -]?shell|\/(Google Chrome|Chromium|chrome|chromium)[^/]*( |$)|browser-child\.mjs/i

/**
 * The server, its agents' workers, the browsers they opened, and everything
 * else they started. `keepers` are the terminals that outlive a server.
 */
export function parts(
  rows: ReadonlyMap<number, Row>,
  server: number,
  keepers: readonly number[]
): Part[] {
  const children = new Map<number, Row[]>()
  for (const row of rows.values()) {
    const list = children.get(row.parent)
    if (list) list.push(row)
    else children.set(row.parent, [row])
  }
  const found = new Map<Part["kind"], Part>()
  const seen = new Set<number>()
  const add = (pid: number, kind: Part["kind"]) => {
    const row = rows.get(pid)
    if (!row || seen.has(pid)) return
    seen.add(pid)
    const own = browser.test(row.args) ? "browsers" : kind
    const part = found.get(own) ?? { kind: own, bytes: 0, processes: 0 }
    part.bytes += row.bytes
    part.processes++
    found.set(own, part)
    for (const child of children.get(pid) ?? [])
      add(
        child.pid,
        own === "server" && /\bworker\.js\b/.test(child.args)
          ? "agents"
          : own === "server" || own === "agents"
            ? "jobs"
            : own
      )
  }
  add(server, "server")
  const above = rows.get(rows.get(server)?.parent ?? 0)
  if (above && /\bsupervisor\.js\b/.test(above.args)) {
    const part = found.get("server")!
    part.bytes += above.bytes
    part.processes++
  }
  for (const pid of keepers) add(pid, "jobs")
  const order = ["server", "agents", "jobs", "browsers"] as const
  return order.flatMap((kind) => found.get(kind) ?? [])
}

/** macOS counts files it could drop at any time as used. `vm_stat` tells. */
export function availableMac(output: string) {
  const size = Number(/page size of (\d+) bytes/.exec(output)?.[1])
  const pages = (name: string) =>
    Number(new RegExp(`^Pages ${name}:\\s+(\\d+)`, "m").exec(output)?.[1])
  const total = pages("free") + pages("inactive") + pages("speculative")
  return Number.isFinite(size * total) ? size * total : undefined
}
export const availableLinux = (meminfo: string) => {
  const kb = Number(/^MemAvailable:\s+(\d+) kB/m.exec(meminfo)?.[1])
  return Number.isFinite(kb) ? kb * 1024 : undefined
}

export function formatBytes(bytes: number) {
  const units = ["B", "KB", "MB", "GB", "TB"]
  let value = bytes
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value >= 10 || !unit ? Math.round(value) : value.toFixed(1)} ${units[unit]}`
}
