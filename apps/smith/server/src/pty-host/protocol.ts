import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

export const PTY_HOST_PROTOCOL = 1

export type PtyMeta = {
  kind: "job" | "shell"
  key: string
  scopeKey: string
  cwd: string
  shell: string
  label?: string
  jobId?: string
  terminalId?: string
}

export type PtyExit = { exitCode: number; signal?: number }

export type PtyInfo = {
  ptyId: string
  pid: number
  device?: string
  cols: number
  rows: number
  meta: PtyMeta
  nextSeq: number
  viewerSeqs: Record<string, number>
  exited?: PtyExit
  journal?: boolean
}

export type SpawnRequest = {
  file: string
  args: string[]
  cwd: string
  env: Record<string, string>
  cols: number
  rows: number
  meta: PtyMeta
  logJobId?: string
}

export type OutputChunk = { seq: number; data: string }

export type HostRequest =
  | { type: "hello"; protocol: number; version: string }
  | { type: "list" }
  | { type: "spawn"; spawn: SpawnRequest }
  | { type: "attach"; ptyId: string; fromSeq?: number }
  | {
      type: "write"
      ptyId: string
      data: string
      viewer?: string
      inputSeq?: number
    }
  | { type: "resize"; ptyId: string; cols: number; rows: number }
  | { type: "signal"; ptyId: string; signal: string; group?: boolean }
  | { type: "forget"; ptyId: string }
  | { type: "stats" }

export type HostEvent =
  | { type: "output"; ptyId: string; seq: number; data: string }
  | { type: "exit"; ptyId: string; exit: PtyExit }

export type HostReply =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string }

export function ptyHostPaths(dataDir: string) {
  const dir = join(dataDir, "pty-host")
  let socket = join(dir, `socket-v${PTY_HOST_PROTOCOL}`)
  if (process.platform !== "win32" && Buffer.byteLength(socket) > 100) {
    const hash = createHash("sha256").update(dataDir).digest("hex").slice(0, 12)
    const uid = process.getuid?.() ?? 0
    socket = join(
      tmpdir(),
      `smith-pty-${uid}-${hash}`,
      `socket-v${PTY_HOST_PROTOCOL}`
    )
  }
  if (process.platform === "win32") {
    const hash = createHash("sha256").update(dataDir).digest("hex").slice(0, 12)
    socket = `\\\\.\\pipe\\smith-pty-host-${hash}-v${PTY_HOST_PROTOCOL}`
  }
  return {
    dir,
    socket,
    pidFile: join(dir, `host-v${PTY_HOST_PROTOCOL}.pid`),
    journal: join(dir, "exits.jsonl"),
    log: join(dir, "host.log"),
  }
}

export function isPtyHost(pid: number) {
  if (!pid || pid === process.pid) return false
  try {
    process.kill(pid, 0)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EPERM") return false
  }
  try {
    const command =
      process.platform === "linux"
        ? readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").join(" ")
        : execFileSync("ps", ["-o", "command=", "-p", String(pid)], {
            encoding: "utf8",
            timeout: 3000,
          })
    return command.includes("pty-host")
  } catch {
    return false
  }
}

export function lineReader(onMessage: (message: unknown) => void) {
  let buffer = ""
  return (chunk: string) => {
    buffer += chunk
    let newline = buffer.indexOf("\n")
    while (newline >= 0) {
      const line = buffer.slice(0, newline)
      buffer = buffer.slice(newline + 1)
      if (line.trim()) {
        try {
          onMessage(JSON.parse(line))
        } catch (error) {
          console.warn("[smith] pty-host: a bad message:", error)
        }
      }
      newline = buffer.indexOf("\n")
    }
  }
}
