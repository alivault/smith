import { request as httpRequest } from "node:http"

import { VERSION } from "../config.ts"
import { isLoopback } from "../security.ts"
import {
  readCache,
  writeCache,
  type MachineCache,
  type MachineProfile,
} from "./profiles.ts"
import {
  cacheFromDiscovery,
  discover,
  HUB_FEATURE,
  installRemote,
  MIN_API_CONTRACT_VERSION,
  MIN_NODE,
  remoteStatus,
  remoteSupportsHub,
  remoteVersion,
  restartRemote,
  startRemote,
  type ProblemReason,
} from "./remote.ts"
import type { MachineTransport } from "./transport.ts"

export const SETUP_STEPS = [
  "ssh",
  "node",
  "smith",
  "install",
  "start",
  "connect",
] as const
export type SetupStepId = (typeof SETUP_STEPS)[number]
export type SetupStepState =
  | "pending"
  | "running"
  | "done"
  | "skipped"
  | "failed"

export type HostKey = {
  host: string
  port: number
  keyType: string
  fingerprint: string
}

export type SetupQuestion =
  | ({ kind: "host-key"; text: string } & HostKey)
  | {
      kind: "install"
      text: string
      version: string
      installed?: string
    }
  | {
      kind: "update"
      text: string
      version: string
      installed?: string
    }

export type SetupReporter = {
  log(message: string): void
  step?(id: SetupStepId, state: SetupStepState, detail?: string): void
  confirm(question: SetupQuestion): Promise<boolean>
}

export interface SetupTransport extends MachineTransport {
  unknownHostKey?(
    error: unknown,
    signal: AbortSignal
  ): Promise<HostKey | undefined>
  trustHostKey?(key: HostKey, signal: AbortSignal): Promise<void>
}

export function remoteJson(transport: MachineTransport, path: string) {
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const request = httpRequest(
      {
        ...transport.endpoint(),
        agent: transport.agent(),
        method: "GET",
        path,
        headers: { host: "127.0.0.1" },
        timeout: 15_000,
      },
      (response) => {
        let text = ""
        response.setEncoding("utf8")
        response.on("data", (chunk: string) => {
          text += chunk
        })
        response.once("end", () => {
          try {
            resolve(JSON.parse(text) as Record<string, unknown>)
          } catch {
            reject(new Error(`${path} did not return JSON`))
          }
        })
      }
    )
    request.once("timeout", () =>
      request.destroy(new Error(`${path} did not answer in time`))
    )
    request.once("error", reject)
    request.end()
  })
}

function versionOf(manifest: Record<string, unknown>) {
  return typeof manifest.version === "string" ? manifest.version : undefined
}

export function keyTypeLabel(keyType: string) {
  if (/ed25519/i.test(keyType)) return "ED25519"
  if (/ecdsa/i.test(keyType)) return "ECDSA"
  if (/rsa/i.test(keyType)) return "RSA"
  return keyType.toUpperCase()
}

export class SetupCanceled extends Error {}

export type SetupOptions = {
  profile: MachineProfile
  transport: SetupTransport
  dir: string
  install: boolean
  reporter: SetupReporter
  signal: AbortSignal
  version?: string
}

export async function runSetup(options: SetupOptions) {
  const { profile, transport, dir, reporter, signal } = options
  const version = options.version ?? VERSION
  const log = (message: string) => reporter.log(message)
  const step = (id: SetupStepId, state: SetupStepState, detail?: string) =>
    reporter.step?.(id, state, detail)
  const confirm = (question: SetupQuestion) => reporter.confirm(question)

  step("ssh", "running")
  log(`Connecting to ${profile.target} with SSH…`)
  try {
    await transport.connect(signal)
  } catch (error) {
    const key = await transport
      .unknownHostKey?.(error, signal)
      .catch(() => undefined)
    if (!key || !transport.trustHostKey) throw error
    const label = keyTypeLabel(key.keyType)
    if (
      !(await confirm({
        kind: "host-key",
        text: `SSH does not know the host key of ${key.host}. Its ${label} key fingerprint is ${key.fingerprint}. Trust it?`,
        ...key,
      }))
    )
      throw new SetupCanceled("Canceled. The host key is not trusted.")
    await transport.trustHostKey(key, signal)
    await transport.connect(signal)
  }
  log("Connected.")
  step("ssh", "done", profile.target)

  step("node", "running")
  let cache: MachineCache = cacheFromDiscovery(
    await discover(transport, signal),
    readCache(dir)
  )
  if (!cache.nodeDir)
    throw new Error(
      `Node.js ${MIN_NODE.join(".")} or later was not found on ${profile.label}. Install it, then try again.`
    )
  const nodeDir = cache.nodeDir
  log(`Node.js ${cache.nodeVersion} in ${nodeDir}`)
  step("node", "done", `Node.js ${cache.nodeVersion ?? ""}`.trim())

  step("smith", "running")
  let installedVersion = cache.smithPath
    ? await remoteVersion(transport, cache)
    : undefined
  const tooOld =
    installedVersion !== undefined &&
    !(await remoteSupportsHub(transport, cache))
  let installed = false
  if (!cache.smithPath || !installedVersion || tooOld) {
    step(
      "smith",
      "skipped",
      tooOld ? `Smith ${installedVersion} is too old` : "Smith is not installed"
    )
    if (!options.install)
      throw new Error(
        `${tooOld ? `smith ${installedVersion} is too old` : "smith was not found"} on ${profile.label}. Run: smith machine add ${profile.target}`
      )
    if (
      !(await confirm({
        kind: "install",
        text: `${tooOld ? `smith ${installedVersion} on ${profile.label} is too old. Install` : "Install"} @alivault/smith@${version} on ${profile.label} with npm (into ~/.local)?`,
        version,
        ...(tooOld && installedVersion ? { installed: installedVersion } : {}),
      }))
    )
      throw new SetupCanceled("Canceled. Smith is not installed.")
    step("install", "running", `Smith ${version}`)
    log("Installing…")
    await installRemote(transport, nodeDir, version)
    cache = cacheFromDiscovery(await discover(transport), cache)
    installedVersion = cache.smithPath
      ? await remoteVersion(transport, cache)
      : undefined
    if (!cache.smithPath || !installedVersion)
      throw new Error(
        `smith is still not found on ${profile.label}. Add ~/.local/bin to PATH there.`
      )
    installed = true
    step("install", "done", `Smith ${installedVersion}`)
  } else step("smith", "done", `Smith ${installedVersion}`)
  log(`smith ${installedVersion} at ${cache.smithPath}`)
  writeCache(dir, cache)

  step("start", "running")
  let status = await remoteStatus(transport, cache, profile)
  if (!status) {
    log(`Starting Smith on ${profile.label}…`)
    await startRemote(transport, cache, profile)
    status = await remoteStatus(transport, cache, profile)
    if (!status) throw new Error(`Smith did not start on ${profile.label}.`)
  } else if (!isLoopback(status.host)) {
    log(
      `Warning: Smith on ${profile.label} listens on ${status.host}, not only on 127.0.0.1. The hub uses SSH; you can restart it with --host 127.0.0.1.`
    )
  }
  await transport.attach(status.port)
  let manifest = await remoteJson(transport, "/api/client/manifest")
  const compatible = (value: Record<string, unknown>) => {
    const features = (value.capabilities as { features?: unknown })?.features
    return (
      Number(value.apiContractVersion ?? 0) >= MIN_API_CONTRACT_VERSION &&
      Array.isArray(features) &&
      features.includes(HUB_FEATURE)
    )
  }
  if (!compatible(manifest)) {
    const running = versionOf(manifest)
    if (!options.install)
      throw new Error(
        `Smith ${running ?? "(unknown version)"} on ${profile.label} is too old for this hub. Update it, or run: smith machine add ${profile.target}`
      )
    if (
      !(await confirm({
        kind: "update",
        text: `Smith ${running ?? "(unknown version)"} on ${profile.label} is too old. Update it to ${version} with npm and restart it? Agents continue after the restart.`,
        version,
        ...(running ? { installed: running } : {}),
      }))
    )
      throw new SetupCanceled(
        "Canceled. Smith on the remote machine is not updated."
      )
    step("install", "running", `Smith ${version}`)
    await installRemote(transport, nodeDir, version)
    cache = cacheFromDiscovery(await discover(transport), cache)
    writeCache(dir, cache)
    installed = true
    step("install", "done", `Smith ${version}`)
    await restartRemote(transport, cache, profile)
    status = await remoteStatus(transport, cache, profile)
    if (!status) throw new Error(`Smith did not start on ${profile.label}.`)
    await transport.attach(status.port)
    manifest = await remoteJson(transport, "/api/client/manifest")
    if (!compatible(manifest))
      throw new Error(`Smith on ${profile.label} is still not compatible.`)
  }
  if (!installed) step("install", "skipped")
  const running = versionOf(manifest) ?? status.version
  writeCache(dir, {
    ...cache,
    port: status.port,
    version: running,
  })
  log(
    `Smith ${versionOf(manifest) ?? "(unknown version)"} runs on ${profile.label} (port ${status.port}).`
  )
  step("start", "done", `Smith ${running} runs (port ${status.port})`)
  return { port: status.port, version: running }
}

export type SetupFailure = {
  message: string
  detail?: string
  needsTerminal?: boolean
  reason?: ProblemReason
  url?: string
  canceled?: boolean
}

const TERMINAL_PATTERNS = [
  /permission denied \([^)]*(password|keyboard-interactive)/i,
  /permission denied \(publickey\)/i,
  /passphrase/i,
  /password/i,
  /keyboard-interactive/i,
  /too many authentication failures/i,
]

export function needsTerminalInput(text: string) {
  if (/identification has changed|host key for .* has changed/i.test(text))
    return false
  return TERMINAL_PATTERNS.some((pattern) => pattern.test(text))
}

export function isUnknownHostKey(text: string) {
  if (/identification has changed|host key for .* has changed/i.test(text))
    return false
  return /no \S+ host key is known for|host key verification failed/i.test(text)
}
