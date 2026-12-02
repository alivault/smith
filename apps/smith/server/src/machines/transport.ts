/**
 * The way from a hub to the Smith server of a remote machine. Version 1 has
 * only SSH (`ssh.ts`). A later transport, for example direct HTTP over the
 * tailnet, can use the same interface.
 */
import type { Agent } from "node:http"

export type ExecResult = { code: number; stdout: string; stderr: string }

/** Where HTTP requests to the remote server go. */
export type Endpoint = { socketPath: string } | { host: string; port: number }

export interface MachineTransport {
  /** Start or check the connection. Never asks the user for input. */
  connect(signal: AbortSignal): Promise<void>
  /** Run a command on the remote host (setup and status only). */
  exec(
    argv: string[],
    options?: { timeoutMs?: number; signal?: AbortSignal }
  ): Promise<ExecResult>
  /** Send requests to this port of the remote host's loopback. */
  attach(remotePort: number): Promise<void>
  /** The local end for HTTP, SSE, and WebSocket requests. */
  endpoint(): Endpoint
  /** An agent for HTTP and SSE requests to the remote server. */
  agent(): Agent
  /** Close the connection. With `exit`, also stop the shared SSH connection. */
  close(options?: { exit?: boolean }): Promise<void>
  /**
   * Call `listener` when SSH waits for a Tailscale SSH check (see
   * `tailscaleCheck`). The SSH command continues to wait, so an approval in
   * the browser lets it continue. Returns a function that stops the calls.
   * Optional: a transport without it reports the check only in its errors.
   */
  onTailscaleCheck?(listener: (check: TailscaleCheck) => void): () => void
}

/** Tailscale SSH in check mode waits until the user approves in a browser. */
export type TailscaleCheck = {
  /** The login URL that approves this connection. */
  url?: string
  /** The lines that Tailscale printed. */
  text: string
}

/** How long an SSH command may wait for a Tailscale SSH check. */
export const TAILSCALE_CHECK_WAIT_MS = 10 * 60_000

/**
 * Whether SSH output shows a Tailscale SSH check, for example:
 *
 *     # Tailscale SSH requires an additional check.
 *     # To authenticate, visit: https://login.tailscale.com/a/l50e25742b22e7
 *
 * Undefined when it does not.
 */
export function tailscaleCheck(output: string): TailscaleCheck | undefined {
  if (
    !/tailscale ssh requires an additional check/i.test(output) &&
    !/to authenticate, visit:\s*https:\/\/login\.tailscale\.com\//i.test(output)
  )
    return undefined
  const url = /https:\/\/login\.tailscale\.com\/\S+/i
    .exec(output)?.[0]
    ?.replace(/[).,]+$/, "")
  const text = lastLines(
    output
      .split(/\r?\n/)
      .filter((line) => /tailscale|authenticate/i.test(line))
      .join("\n")
  )
  return { ...(url ? { url } : {}), text }
}

/** A failed SSH or remote command, with the last lines of its errors. */
export class TransportError extends Error {
  readonly code: number
  readonly stderr: string
  constructor(message: string, code: number, stderr: string) {
    super(message)
    this.code = code
    this.stderr = stderr
  }
}

/** Quote one argument for a POSIX shell and for fish. */
export function shellQuote(value: string) {
  if (/^[\w@%+=:,./-]+$/.test(value)) return value
  return `'${value.replace(/'/g, `'"'"'`)}'`
}

/** The last lines of command errors, for a notice. */
export function lastLines(text: string, count = 6) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .slice(-count)
    .join("\n")
}
