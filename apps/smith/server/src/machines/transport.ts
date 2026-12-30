import type { Agent } from "node:http"

export type ExecResult = { code: number; stdout: string; stderr: string }

export type Endpoint = { socketPath: string } | { host: string; port: number }

export interface MachineTransport {
  connect(signal: AbortSignal): Promise<void>
  exec(
    argv: string[],
    options?: { timeoutMs?: number; signal?: AbortSignal }
  ): Promise<ExecResult>
  attach(remotePort: number): Promise<void>
  endpoint(): Endpoint
  agent(): Agent
  close(options?: { exit?: boolean }): Promise<void>
  onTailscaleCheck?(listener: (check: TailscaleCheck) => void): () => void
}

export type TailscaleCheck = {
  url?: string
  text: string
}

export const TAILSCALE_CHECK_WAIT_MS = 10 * 60_000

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

export class TransportError extends Error {
  readonly code: number
  readonly stderr: string
  constructor(message: string, code: number, stderr: string) {
    super(message)
    this.code = code
    this.stderr = stderr
  }
}

export function shellQuote(value: string) {
  if (/^[\w@%+=:,./-]+$/.test(value)) return value
  return `'${value.replace(/'/g, `'"'"'`)}'`
}

export function lastLines(text: string, count = 6) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .slice(-count)
    .join("\n")
}
