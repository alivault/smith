import { createPrivateKey, sign, type KeyObject } from "node:crypto"
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs"
import {
  connect,
  constants,
  type ClientHttp2Session,
  type IncomingHttpHeaders,
} from "node:http2"
import { homedir } from "node:os"
import { isAbsolute, join, resolve } from "node:path"

export type ApnsEnvironment = "development" | "production"

export const APNS_DEFAULT_TEAM_ID = "ZJDZ622NMU"
export const APNS_DEFAULT_BUNDLE_ID = "net.aliabbas.smith.native"

export const APNS_ORIGINS: Record<ApnsEnvironment, string> = {
  production: "https://api.push.apple.com",
  development: "https://api.sandbox.push.apple.com",
}

export const APNS_TOKEN_TTL_MS = 50 * 60_000

export type ApnsConfig = {
  keyId: string
  teamId: string
  bundleId: string
  keyPath: string
}

export type ApnsStatus = {
  configured: boolean
  keyId?: string
  teamId: string
  bundleId: string
  error?: string
}

function configFile(dataDir: string) {
  return join(dataDir, "apns.json")
}

function expandPath(dataDir: string, path: string) {
  const home = path.replace(/^~(?=$|\/)/, homedir())
  return isAbsolute(home) ? home : resolve(dataDir, home)
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

export function readApnsConfig(dataDir: string): {
  config?: ApnsConfig
  status: ApnsStatus
} {
  const file = configFile(dataDir)
  const empty: ApnsStatus = {
    configured: false,
    teamId: APNS_DEFAULT_TEAM_ID,
    bundleId: APNS_DEFAULT_BUNDLE_ID,
  }
  if (!existsSync(file)) return { status: empty }
  let raw: Record<string, unknown>
  try {
    raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>
  } catch {
    return { status: { ...empty, error: "apns.json is not valid JSON" } }
  }
  const keyId = text(raw.keyId)
  const teamId = text(raw.teamId) ?? APNS_DEFAULT_TEAM_ID
  const bundleId = text(raw.bundleId) ?? APNS_DEFAULT_BUNDLE_ID
  if (!keyId)
    return {
      status: { ...empty, teamId, bundleId, error: "apns.json has no keyId" },
    }
  const keyPath = expandPath(
    dataDir,
    text(raw.keyPath) ?? join("apns", `AuthKey_${keyId}.p8`)
  )
  const status = { keyId, teamId, bundleId }
  if (!existsSync(keyPath))
    return {
      status: {
        ...status,
        configured: false,
        error: "The APNs key file is missing",
      },
    }
  return {
    config: { keyId, teamId, bundleId, keyPath },
    status: { ...status, configured: true },
  }
}

export function loadApnsKey(pem: string | Buffer): KeyObject {
  const key = createPrivateKey(pem)
  if (
    key.asymmetricKeyType !== "ec" ||
    key.asymmetricKeyDetails?.namedCurve !== "prime256v1"
  )
    throw new Error("The APNs key must be an EC P-256 key (a .p8 file)")
  return key
}

export function installApnsKey(
  dataDir: string,
  options: {
    keyFile: string
    keyId?: string
    teamId?: string
    bundleId?: string
  }
): ApnsConfig {
  const source = expandPath(process.cwd(), options.keyFile)
  const keyId =
    text(options.keyId) ?? /AuthKey_([A-Z0-9]+)\.p8$/i.exec(source)?.[1]
  if (!keyId)
    throw new Error(
      "Give the key ID with --key-id (it is in the key's file name: AuthKey_<id>.p8)"
    )
  if (!/^[A-Z0-9]{10}$/i.test(keyId))
    throw new Error("The key ID has 10 letters and digits")
  loadApnsKey(readFileSync(source))
  const previous = readApnsConfig(dataDir).status
  const teamId = text(options.teamId) ?? previous.teamId ?? APNS_DEFAULT_TEAM_ID
  const bundleId =
    text(options.bundleId) ?? previous.bundleId ?? APNS_DEFAULT_BUNDLE_ID
  const dir = join(dataDir, "apns")
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const keyPath = join(dir, `AuthKey_${keyId}.p8`)
  if (resolve(source) !== keyPath) copyFileSync(source, keyPath)
  chmodSync(keyPath, 0o600)
  const file = configFile(dataDir)
  const temporary = `${file}.tmp`
  writeFileSync(
    temporary,
    `${JSON.stringify({ keyId, teamId, keyPath, bundleId }, null, 2)}\n`,
    { mode: 0o600 }
  )
  renameSync(temporary, file)
  return { keyId, teamId, bundleId, keyPath }
}

function base64url(value: string | Buffer) {
  return Buffer.from(value).toString("base64url")
}

export function apnsJwt(
  config: Pick<ApnsConfig, "keyId" | "teamId">,
  key: KeyObject,
  issuedAtMs: number
) {
  const header = base64url(JSON.stringify({ alg: "ES256", kid: config.keyId }))
  const claims = base64url(
    JSON.stringify({
      iss: config.teamId,
      iat: Math.floor(issuedAtMs / 1000),
    })
  )
  const signature = sign("sha256", Buffer.from(`${header}.${claims}`), {
    key,
    dsaEncoding: "ieee-p1363",
  })
  return `${header}.${claims}.${base64url(signature)}`
}

export type ApnsAlert = {
  title: string
  body: string
  collapseId?: string
  threadId?: string
  badge?: number
  data?: Record<string, unknown>
  ttlSeconds?: number
}

export type ApnsDeviceTarget = {
  token: string
  environment: ApnsEnvironment
  bundleId?: string
  sound?: string
}

export type ApnsResult =
  | { ok: true; status: number; apnsId?: string }
  | {
      ok: false
      status?: number
      reason: string
      gone: boolean
      host: string
    }

function clipBytes(value: string, bytes: number) {
  let result = ""
  let size = 0
  for (const char of value) {
    const next = Buffer.byteLength(char)
    if (size + next > bytes) break
    result += char
    size += next
  }
  return result
}

export function apnsRequest(
  config: Pick<ApnsConfig, "bundleId">,
  device: ApnsDeviceTarget,
  alert: ApnsAlert,
  nowMs: number
) {
  const headers: Record<string, string> = {
    "apns-topic": device.bundleId ?? config.bundleId,
    "apns-push-type": "alert",
    "apns-priority": "10",
    "apns-expiration": String(
      Math.floor(nowMs / 1000) + (alert.ttlSeconds ?? 3600)
    ),
  }
  const collapseId = alert.collapseId && clipBytes(alert.collapseId, 64)
  if (collapseId) headers["apns-collapse-id"] = collapseId
  const aps: Record<string, unknown> = {
    alert: { title: alert.title, body: alert.body },
  }
  if (device.sound !== "none") aps.sound = device.sound ?? "default"
  if (alert.threadId) aps["thread-id"] = alert.threadId
  if (typeof alert.badge === "number") aps.badge = alert.badge
  const payload = { ...alert.data, aps }
  return { headers, body: JSON.stringify(payload) }
}

export type ApnsSenderOptions = {
  origins?: Partial<Record<ApnsEnvironment, string>>
  now?: () => number
  timeoutMs?: number
}

export class ApnsSender {
  readonly #origins: Record<ApnsEnvironment, string>
  readonly #now: () => number
  readonly #timeoutMs: number
  readonly #sessions = new Map<string, ClientHttp2Session>()
  #token: { id: string; jwt: string; issuedAt: number } | undefined
  #key: { path: string; pem: string; key: KeyObject } | undefined

  constructor(options: ApnsSenderOptions = {}) {
    this.#origins = { ...APNS_ORIGINS, ...options.origins }
    this.#now = options.now ?? Date.now
    this.#timeoutMs = options.timeoutMs ?? 10_000
  }

  token(config: ApnsConfig) {
    const id = `${config.teamId}/${config.keyId}/${config.keyPath}`
    const now = this.#now()
    if (
      this.#token &&
      this.#token.id === id &&
      now - this.#token.issuedAt < APNS_TOKEN_TTL_MS
    )
      return this.#token.jwt
    const jwt = apnsJwt(config, this.#privateKey(config.keyPath), now)
    this.#token = { id, jwt, issuedAt: now }
    return jwt
  }

  #privateKey(path: string) {
    const pem = readFileSync(path, "utf8")
    if (this.#key?.path !== path || this.#key.pem !== pem)
      this.#key = { path, pem, key: loadApnsKey(pem) }
    return this.#key.key
  }

  host(environment: ApnsEnvironment) {
    try {
      return new URL(this.#origins[environment]).host
    } catch {
      return this.#origins[environment]
    }
  }

  #session(origin: string) {
    const open = this.#sessions.get(origin)
    if (open && !open.closed && !open.destroyed) return open
    const session = connect(origin)
    session.unref()
    const forget = () => {
      if (this.#sessions.get(origin) === session) this.#sessions.delete(origin)
    }
    session.on("error", forget)
    session.on("goaway", forget)
    session.on("close", forget)
    this.#sessions.set(origin, session)
    return session
  }

  async send(
    config: ApnsConfig,
    device: ApnsDeviceTarget,
    alert: ApnsAlert
  ): Promise<ApnsResult> {
    const host = this.host(device.environment)
    let jwt: string
    try {
      jwt = this.token(config)
    } catch (error) {
      return {
        ok: false,
        reason: `key: ${(error as Error).message}`,
        gone: false,
        host,
      }
    }
    const { headers, body } = apnsRequest(config, device, alert, this.#now())
    let response: { status: number; headers: IncomingHttpHeaders; body: string }
    try {
      response = await this.#request(
        device.environment,
        {
          ...headers,
          [constants.HTTP2_HEADER_METHOD]: "POST",
          [constants.HTTP2_HEADER_PATH]: `/3/device/${device.token}`,
          authorization: `bearer ${jwt}`,
          "content-type": "application/json",
        },
        body
      )
    } catch (error) {
      return { ok: false, reason: (error as Error).message, gone: false, host }
    }
    if (response.status === 200) {
      const apnsId = response.headers["apns-id"]
      return {
        ok: true,
        status: 200,
        ...(typeof apnsId === "string" ? { apnsId } : {}),
      }
    }
    let reason = ""
    try {
      const parsed = (JSON.parse(response.body) as { reason?: unknown }).reason
      reason = typeof parsed === "string" ? parsed : ""
    } catch {
      reason = response.body.trim().slice(0, 200)
    }
    if (response.status === 403 && /ProviderToken|BadJwtToken/i.test(reason))
      this.#token = undefined
    const gone =
      response.status === 410 ||
      (response.status === 400 &&
        (reason === "BadDeviceToken" || reason === "Unregistered"))
    return { ok: false, status: response.status, reason, gone, host }
  }

  #request(
    environment: ApnsEnvironment,
    headers: Record<string, string>,
    body: string
  ) {
    return new Promise<{
      status: number
      headers: IncomingHttpHeaders
      body: string
    }>((done, fail) => {
      let session: ClientHttp2Session
      try {
        session = this.#session(this.#origins[environment])
      } catch (error) {
        fail(error as Error)
        return
      }
      const stream = session.request(headers)
      let status = 0
      let responseHeaders: IncomingHttpHeaders = {}
      let data = ""
      const timer = setTimeout(() => {
        stream.close(constants.NGHTTP2_CANCEL)
        fail(new Error("APNs did not answer in time"))
      }, this.#timeoutMs)
      timer.unref()
      stream.setEncoding("utf8")
      stream.on("response", (received) => {
        responseHeaders = received
        status = Number(received[constants.HTTP2_HEADER_STATUS] ?? 0)
      })
      stream.on("data", (chunk: string) => (data += chunk))
      stream.on("end", () => {
        clearTimeout(timer)
        done({ status, headers: responseHeaders, body: data })
      })
      stream.on("error", (error) => {
        clearTimeout(timer)
        fail(error)
      })
      stream.end(body)
    })
  }

  close() {
    for (const session of this.#sessions.values()) session.close()
    this.#sessions.clear()
  }
}
