import { execFile } from "node:child_process"
import { readFile } from "node:fs/promises"
import { freemem, totalmem } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import {
  allow,
  callerKeyOf,
  deny,
  type FacetHost,
  type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1"
import {
  callerOfPrincipal,
  OwnerAccess,
  Things,
} from "@earendil-works/pi-roam/v1/server"
import { Resources } from "./contract.ts"
import {
  availableLinux,
  availableMac,
  type Memory,
  parts,
  processes,
} from "./memory.ts"

const run = promisify(execFile)
async function output(file: string, args: string[]) {
  try {
    const { stdout } = await run(file, args, {
      timeout: 5000,
      maxBuffer: 16 * 1024 * 1024,
      env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LC_ALL: "C" },
    })
    return stdout
  } catch {
    return ""
  }
}
/**
 * Terminals and jobs outlive a server, so their keepers are not its children.
 * Each one writes down which installation it is of.
 */
async function keepers(list: string, scope: string) {
  const found: number[] = []
  for (const line of list.split("\n")) {
    const match = /^\s*(\d+)\s.*pi-env hold (\/\S+) (\w+)$/.exec(line)
    if (!match) continue
    try {
      const file = await readFile(join(match[2]!, `${match[3]}.json`), "utf8")
      if ((JSON.parse(file) as { scope?: unknown }).scope === scope)
        found.push(Number(match[1]))
    } catch {
      // Ended meanwhile.
    }
  }
  return found
}
async function measure(scope: string): Promise<Memory> {
  const list = await output("ps", ["-axo", "pid=,ppid=,rss=,args="])
  const available =
    process.platform === "darwin"
      ? availableMac(await output("vm_stat", []))
      : process.platform === "linux"
        ? availableLinux(
            await readFile("/proc/meminfo", "utf8").catch(() => "")
          )
        : undefined
  return {
    total: totalmem(),
    available: available ?? freemem(),
    parts: parts(processes(list), process.pid, await keepers(list, scope)),
  }
}

export function serveResources(host: FacetHost<PiRoamPrincipal>) {
  let last: { at: number; memory: Promise<Memory> } | undefined
  host.serve(
    Resources,
    (_params, _principal, _admitted, self) => {
      const things = self.get(Things, {})
      return {
        // Several open pages ask for the same numbers.
        memory: async (_, ctx) => {
          const scope = `pi.terminals.kept:${await things.pi({}, ctx)}`
          if (!last || Date.now() - last.at > 2000)
            last = { at: Date.now(), memory: measure(scope) }
          return last.memory
        },
      }
    },
    {
      admit(_params, principal, self) {
        const { owner } = self.get(OwnerAccess, {
          callerKey: callerKeyOf(callerOfPrincipal(principal)),
        })
        return self.derive([owner], ([yes]) =>
          principal.kind === "person" && yes
            ? allow({})
            : deny("Memory requires the owner")
        )
      },
    }
  )
}
