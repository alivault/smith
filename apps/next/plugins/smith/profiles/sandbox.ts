import { spawn } from "node:child_process"
import { realpath, stat } from "node:fs/promises"
import { isAbsolute } from "node:path"

const maxBytes = 64 * 1024
const timeoutMs = 30_000

// Stricter than Smith's network-capable Seatbelt policy: no writable host
// temp directories, no service lookups, no sockets. Never interpolate paths.
const seatbelt = `(version 1)
(deny default)
(allow process-exec process-fork)
(allow signal (target same-sandbox))
(allow process-info* (target same-sandbox))
(allow file-read*)
(allow file-write* (literal "/dev/null"))
(allow sysctl-read)`

// A network namespace alone still leaves filesystem Unix sockets reachable.
// Bubblewrap takes a classic seccomp BPF program on fd 3. Only support ABIs
// with known syscall numbers; reject compat ABIs and x32, and prohibit new
// sockets, connecting inherited descriptors and asynchronous I/O rings.
function offlineFilter(arch: string) {
  const abi =
    arch === "x64"
      ? { audit: 0xc000003e, socket: 41, connect: 42 }
      : arch === "arm64"
        ? { audit: 0xc00000b7, socket: 198, connect: 203 }
        : undefined
  if (!abi) throw new Error("Unsupported sandbox architecture")
  const kill = 0x80000000,
    deny = 0x00050001,
    allow = 0x7fff0000
  const instructions = [
    [0x20, 0, 0, 4], // load seccomp_data.arch
    [0x15, 1, 0, abi.audit],
    [0x06, 0, 0, kill],
    [0x20, 0, 0, 0], // load seccomp_data.nr
    [0x35, 0, 1, 0x40000000],
    [0x06, 0, 0, kill],
    ...[abi.socket, abi.connect, 425 /* io_uring_setup */].flatMap((n) => [
      [0x15, 0, 1, n],
      [0x06, 0, 0, deny],
    ]),
    [0x06, 0, 0, allow],
  ]
  const program = Buffer.alloc(instructions.length * 8)
  instructions.forEach(([op, yes, no, value], i) => {
    program.writeUInt16LE(op, i * 8)
    program[i * 8 + 2] = yes
    program[i * 8 + 3] = no
    program.writeUInt32LE(value, i * 8 + 4)
  })
  return program
}

/** Pure launch plan. The caller supplies a canonical, trusted local directory. */
export function sandboxPlan(
  platform: string,
  arch: string,
  cwd: string,
  command: string
) {
  if (!isAbsolute(cwd) || cwd.includes("\0"))
    throw new Error("Expected an absolute local directory")
  if (
    typeof command !== "string" ||
    !command.trim() ||
    command.includes("\0") ||
    Buffer.byteLength(command) > maxBytes
  )
    throw new Error("Invalid sandbox command")
  const shell = ["/bin/bash", "--noprofile", "--norc", "-c", "--", command]
  const env = {
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
    LANG: "C",
    HOME: "/nonexistent",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_TERMINAL_PROMPT: "0",
  }
  if (platform === "darwin")
    return {
      file: "/usr/bin/sandbox-exec",
      args: ["-p", seatbelt, ...shell],
      env,
      filter: undefined,
    }
  if (platform !== "linux") throw new Error("Unsupported sandbox platform")
  const args = [
    "--unshare-all",
    "--die-with-parent",
    "--new-session",
    "--cap-drop",
    "ALL",
    "--ro-bind",
    "/",
    "/",
    "--dev",
    "/dev",
    "--proc",
    "/proc",
  ]
  for (const path of ["/tmp", "/run"]) {
    args.push("--tmpfs", path)
    if (cwd === path || cwd.startsWith(`${path}/`))
      args.push("--ro-bind", cwd, cwd)
  }
  args.push("--chdir", cwd, "--seccomp", "3", "--", ...shell)
  return { file: "/usr/bin/bwrap", args, env, filter: offlineFilter(arch) }
}

/** Local only. Read-only does not mean confidential: host files are readable.
 * Missing sandbox binaries or unsupported policy features never fall back. */
export async function runSandbox(
  command: string,
  cwd: string,
  signal?: AbortSignal,
  check?: () => void
): Promise<{ output: string; code: number }> {
  signal?.throwIfAborted()
  if (!isAbsolute(cwd)) throw new Error("Expected an absolute local directory")
  const folder = await realpath(cwd)
  if (!(await stat(folder)).isDirectory())
    throw new Error("Expected a directory")
  if (folder !== cwd) throw new Error("Sandbox folder changed")
  const plan = sandboxPlan(process.platform, process.arch, folder, command)
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    check?.()
    const child = spawn(plan.file, plan.args, {
      cwd: folder,
      env: plan.env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe", plan.filter ? "pipe" : "ignore"],
    })
    const chunks: Buffer[] = []
    let bytes = 0
    let stopped = false
    function cleanup() {
      clearTimeout(timer)
      signal?.removeEventListener("abort", abort)
    }
    let signalled = false
    function killGroup() {
      if (!child.pid || signalled) return
      signalled = true
      try {
        process.kill(-child.pid, "SIGKILL")
      } catch {
        if (child.exitCode === null && child.signalCode === null)
          child.kill("SIGKILL")
      }
    }
    function stop(error: Error) {
      if (stopped) return
      stopped = true
      cleanup()
      killGroup()
      child.stdout?.destroy()
      child.stderr?.destroy()
      reject(error)
    }
    const abort = () => stop(new Error("Sandbox cancelled"))
    const timer = setTimeout(
      () => stop(new Error("Sandbox timed out")),
      timeoutMs
    )
    signal?.addEventListener("abort", abort, { once: true })
    child.on("error", stop)
    child.once("exit", () => {
      if (!stopped) killGroup()
    })
    child.once("close", (code) => {
      if (stopped) return
      stopped = true
      cleanup()
      if (code === null) reject(new Error("Sandbox terminated by signal"))
      else resolve({ output: Buffer.concat(chunks).toString("utf8"), code })
    })
    for (const stream of [child.stdout, child.stderr]) {
      stream?.on("error", stop)
      stream?.on("data", (chunk: Buffer) => {
        if (stopped) return
        bytes += chunk.length
        if (bytes > maxBytes) stop(new Error("Sandbox output limit exceeded"))
        else chunks.push(chunk)
      })
    }
    if (plan.filter) {
      const pipe = child.stdio[3]
      if (!pipe || !("end" in pipe))
        return stop(new Error("Missing sandbox policy pipe"))
      pipe.on("error", stop)
      pipe.end(plan.filter)
    }
  })
}
