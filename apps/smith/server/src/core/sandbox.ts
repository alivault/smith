import { execFile } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { realpath } from "node:fs/promises"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { promisify } from "node:util"

const run = promisify(execFile)

export const SANDBOX_SCRIPT_ENV = "SMITH_SANDBOX_SCRIPT"

export const SANDBOX_POLICY_ENV = "SMITH_SANDBOX_POLICY"

export type SandboxMode = "sandbox" | "sandbox-net"

const SANDBOX_EXEC = "/usr/bin/sandbox-exec"

const CACHE_DIRS = [".cache", ".local/state", ".npm"]

let available: Promise<boolean> | undefined

export function sandboxAvailable() {
  available ??= (async () => {
    if (process.platform === "darwin") {
      if (!existsSync(SANDBOX_EXEC)) return false
      try {
        await run(SANDBOX_EXEC, ["-p", seatbeltPolicy({}), "/usr/bin/true"], {
          timeout: 10_000,
        })
        return true
      } catch {
        return false
      }
    }
    if (process.platform !== "linux") return false
    try {
      await run(
        "bwrap",
        ["--ro-bind", "/", "/", "--unshare-all", "--", "/bin/true"],
        { timeout: 10_000 }
      )
      return true
    } catch {
      return false
    }
  })()
  return available
}

function mountPoints() {
  try {
    return readFileSync("/proc/self/mountinfo", "utf8")
      .split("\n")
      .map((line) => line.split(" ")[4])
      .filter((point): point is string => Boolean(point))
      .map((point) =>
        point.replace(/\\([0-7]{3})/g, (_, code: string) =>
          String.fromCharCode(Number.parseInt(code, 8))
        )
      )
  } catch {
    return []
  }
}

export function overlayDirs(
  workDir: string,
  options: { home?: string; mounts?: readonly string[] } = {}
) {
  const home = resolve(options.home ?? homedir())
  const mounts = options.mounts ?? mountPoints()
  const hasMountInside = (dir: string) =>
    mounts.some((point) => point.startsWith(`${dir}/`))
  const candidates = [
    resolve(workDir),
    ...CACHE_DIRS.map((dir) => join(home, dir)),
  ]
  const dirs: string[] = []
  for (const dir of candidates) {
    if (dir === "/" || dir === home || dirs.includes(dir)) continue
    if (dirs.some((other) => dir.startsWith(`${other}/`))) continue
    if (!existsSync(dir) || hasMountInside(dir)) continue
    dirs.push(dir)
  }
  return dirs
}

function quote(word: string) {
  return /^[\w@%+=:,./-]+$/.test(word)
    ? word
    : `'${word.replace(/'/g, `'"'"'`)}'`
}

export function sandboxArgs(
  cwd: string,
  overlays: readonly string[],
  uid = process.getuid?.() ?? 0,
  options: { network?: boolean } = {}
) {
  const args = [
    "--ro-bind",
    "/",
    "/",
    "--dev",
    "/dev",
    "--proc",
    "/proc",
    "--tmpfs",
    "/tmp",
  ]
  const runtimeDir = `/run/user/${uid}`
  if (existsSync(runtimeDir)) args.push("--tmpfs", runtimeDir)
  for (const dir of overlays)
    args.push("--overlay-src", dir, "--tmp-overlay", dir)
  const covered = overlays.some(
    (dir) => cwd === dir || cwd.startsWith(`${dir}/`)
  )
  if ((cwd === "/tmp" || cwd.startsWith("/tmp/")) && !covered)
    args.push("--ro-bind", cwd, cwd)
  args.push("--unshare-all")
  if (options.network) args.push("--share-net")
  args.push("--die-with-parent", "--new-session", "--chdir", cwd)
  return args
}

async function workDirOf(cwd: string) {
  try {
    const { stdout } = await run(
      "git",
      ["-C", cwd, "rev-parse", "--show-toplevel"],
      { timeout: 5000 }
    )
    return stdout.trim() || cwd
  } catch {
    return cwd
  }
}

function sbplString(value: string) {
  return `"${value.replace(/[\\"]/g, (char) => `\\${char}`)}"`
}

const SEATBELT_TEMP_DIRS = ["/private/tmp", "/private/var/folders"]

export function seatbeltPolicy(options: {
  workDir?: string
  network?: boolean
}) {
  const lines = [
    "(version 1)",
    "(deny default)",
    "(allow process-exec process-fork)",
    "(allow signal (target same-sandbox))",
    "(allow process-info* (target same-sandbox))",
    "(allow file-read*)",
    "(allow file-write*",
    ...SEATBELT_TEMP_DIRS.map((dir) => `  (subpath ${sbplString(dir)})`),
    '  (literal "/dev/null") (literal "/dev/zero") (literal "/dev/dtracehelper")',
    '  (regex #"^/dev/tty") (regex #"^/dev/fd/"))',
    '(allow file-ioctl (literal "/dev/null") (literal "/dev/dtracehelper") (regex #"^/dev/tty"))',
    "(allow sysctl-read)",
    "(allow ipc-posix-sem ipc-posix-shm)",
    "(allow pseudo-tty)",
    "(allow mach-lookup",
    '  (global-name "com.apple.system.opendirectoryd.libinfo")',
    '  (global-name "com.apple.system.logger")',
    '  (global-name "com.apple.system.notification_center")',
    '  (global-name "com.apple.PowerManagement.control"))',
  ]
  const workDir = options.workDir
  if (
    workDir &&
    workDir !== "/" &&
    !SEATBELT_TEMP_DIRS.some(
      (dir) => workDir === dir || dir.startsWith(`${workDir}/`)
    )
  )
    lines.push(`(deny file-write* (subpath ${sbplString(workDir)}))`)
  if (options.network)
    lines.push(
      "(allow network-outbound network-inbound system-socket)",
      "(allow mach-lookup",
      '  (global-name "com.apple.SystemConfiguration.configd")',
      '  (global-name "com.apple.SystemConfiguration.DNSConfiguration")',
      '  (global-name "com.apple.dnssd.service")',
      '  (global-name "com.apple.networkd")',
      '  (global-name "com.apple.trustd")',
      '  (global-name "com.apple.trustd.agent")',
      '  (global-name "com.apple.TrustEvaluationAgent")',
      '  (global-name "com.apple.ocspd")',
      '  (global-name "com.apple.SecurityServer"))',
      '(deny network-outbound (remote ip "localhost:*"))',
      "(deny network-outbound (remote unix-socket))",
      '(allow network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))'
    )
  return lines.join("\n")
}

export async function sandboxExecution(
  execution: {
    command: string
    cwd: string
    env: Record<string, string>
  },
  mode: SandboxMode = "sandbox"
) {
  const network = mode === "sandbox-net"
  const workDir = await workDirOf(execution.cwd)
  execution.env[SANDBOX_SCRIPT_ENV] = execution.command
  if (process.platform === "darwin") {
    execution.env[SANDBOX_POLICY_ENV] = seatbeltPolicy({
      workDir: await realpath(workDir).catch(() => workDir),
      network,
    })
    execution.command = `exec ${SANDBOX_EXEC} -p "$${SANDBOX_POLICY_ENV}" bash -c "$${SANDBOX_SCRIPT_ENV}"`
    return
  }
  const overlays = overlayDirs(workDir)
  execution.command = [
    "exec bwrap",
    ...sandboxArgs(execution.cwd, overlays, undefined, { network }).map(quote),
    `-- bash -c "$${SANDBOX_SCRIPT_ENV}"`,
  ].join(" ")
}
