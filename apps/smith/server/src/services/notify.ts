import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs"
import { randomUUID } from "node:crypto"
import { dirname, join } from "node:path"

import webpush, { type PushSubscription } from "web-push"

import {
  ApnsSender,
  readApnsConfig,
  type ApnsEnvironment,
  type ApnsStatus,
} from "./apns.ts"

type StoredSubscription = PushSubscription & {
  addedAt: number
  label?: string
  origin?: string
  userAgent?: string
}

type StoredApnsDevice = {
  id: string
  token: string
  environment: ApnsEnvironment
  addedAt: number
  label?: string
  bundleId?: string
  sound?: string
}

type PushFile = {
  vapid: { publicKey: string; privateKey: string }
  subscriptions: StoredSubscription[]
  apns?: StoredApnsDevice[]
}

export type ApnsDevice = {
  id: string
  label?: string
  environment: ApnsEnvironment
  bundleId?: string
  sound?: string
  addedAt: number
  tokenSuffix: string
}

export type ApnsRegistration = {
  token: string
  environment: ApnsEnvironment
  label?: string
  bundleId?: string
  sound?: string
}

export type SendResult = {
  delivered: number
  webPush: { sent: number; failed: number; removed: number }
  apns: {
    sent: number
    failed: number
    removed: number
    errors: string[]
  }
  ntfy: { sent: number; error?: string }
}

export type PushDevice = {
  endpoint: string
  label?: string
  origin?: string
  addedAt: number
}

export type SubscribeOptions = {
  label?: string
  origin?: string
  userAgent?: string
}

export type SendOptions = {
  ntfy?: boolean
  push?: boolean
}

function sameBrowser(item: StoredSubscription, userAgent: string) {
  if (item.userAgent) return item.userAgent === userAgent
  return !item.origin && item.label === userAgent.slice(0, 80)
}

export type Notification = {
  title: string
  body: string
  url?: string
  tag?: string
  level?: "info" | "success" | "warning" | "error"
  machineId?: string
  agentId?: string
  badge?: number
}

type PushSender = typeof webpush.sendNotification

export type NotifierOptions = {
  sendPush?: PushSender
  apns?: ApnsSender
  silencePush?: () => boolean
  pushNote?: () => string
}

export class Notifier {
  readonly #file: string
  readonly #ntfyUrl: () => string
  readonly #sendPush: PushSender
  readonly #dataDir: string
  readonly #apns: ApnsSender
  readonly #silencePush: () => boolean
  readonly #pushNote: (() => string) | undefined
  #data: PushFile

  constructor(
    dataDir: string,
    ntfyUrl: () => string,
    options: NotifierOptions | PushSender = {}
  ) {
    const { sendPush, apns, silencePush, pushNote } =
      typeof options === "function" ? { sendPush: options } : options
    this.#dataDir = dataDir
    this.#file = join(dataDir, "push.json")
    this.#ntfyUrl = ntfyUrl
    this.#sendPush =
      sendPush ?? ((...args) => webpush.sendNotification(...args))
    this.#apns = apns ?? new ApnsSender()
    this.#silencePush = silencePush ?? (() => false)
    this.#pushNote = pushNote
    this.#data = this.#load()
  }

  #load(): PushFile {
    try {
      if (existsSync(this.#file)) {
        const data = JSON.parse(readFileSync(this.#file, "utf8")) as PushFile
        if (data.vapid?.publicKey && data.vapid.privateKey)
          return {
            ...data,
            subscriptions: data.subscriptions ?? [],
            apns: data.apns ?? [],
          }
      }
    } catch {}
    const keys = webpush.generateVAPIDKeys()
    const data: PushFile = { vapid: keys, subscriptions: [], apns: [] }
    this.#save(data)
    return data
  }

  #save(data = this.#data) {
    mkdirSync(dirname(this.#file), { recursive: true })
    const temporary = `${this.#file}.tmp`
    writeFileSync(temporary, JSON.stringify(data, null, 2), { mode: 0o600 })
    renameSync(temporary, this.#file)
  }

  get publicKey() {
    return this.#data.vapid.publicKey
  }

  get isPushSilenced() {
    return this.#silencePush()
  }

  get subscriptionCount() {
    return this.#data.subscriptions.length
  }

  get devices(): PushDevice[] {
    return this.#data.subscriptions.map((item) => ({
      endpoint: item.endpoint,
      addedAt: item.addedAt,
      ...(item.label ? { label: item.label } : {}),
      ...(item.origin ? { origin: item.origin } : {}),
    }))
  }

  subscribe(
    subscription: PushSubscription,
    { label, origin, userAgent }: SubscribeOptions = {}
  ) {
    if (!subscription?.endpoint || !subscription.keys?.p256dh)
      throw new Error("Invalid push subscription")
    this.#data.subscriptions = [
      ...this.#data.subscriptions.filter(
        (item) =>
          item.endpoint !== subscription.endpoint &&
          !(userAgent && sameBrowser(item, userAgent))
      ),
      {
        ...subscription,
        addedAt: Date.now(),
        ...(label ? { label } : {}),
        ...(origin ? { origin } : {}),
        ...(userAgent ? { userAgent } : {}),
      },
    ]
    this.#save()
  }

  unsubscribe(endpoint: string) {
    const before = this.#data.subscriptions.length
    this.#data.subscriptions = this.#data.subscriptions.filter(
      (item) => item.endpoint !== endpoint
    )
    if (this.#data.subscriptions.length !== before) this.#save()
  }

  has(endpoint: string) {
    return this.#data.subscriptions.some((item) => item.endpoint === endpoint)
  }

  get apnsStatus(): ApnsStatus & { devices: number } {
    return {
      ...readApnsConfig(this.#dataDir).status,
      devices: this.#apnsDevices.length,
    }
  }

  get #apnsDevices() {
    return (this.#data.apns ??= [])
  }

  get apnsDevices(): ApnsDevice[] {
    return this.#apnsDevices.map((item) => ({
      id: item.id,
      environment: item.environment,
      addedAt: item.addedAt,
      tokenSuffix: item.token.slice(-6),
      ...(item.label ? { label: item.label } : {}),
      ...(item.bundleId ? { bundleId: item.bundleId } : {}),
      ...(item.sound ? { sound: item.sound } : {}),
    }))
  }

  registerApns({
    token,
    environment,
    label,
    bundleId,
    sound,
  }: ApnsRegistration) {
    const clean = typeof token === "string" ? token.trim().toLowerCase() : ""
    if (!/^[0-9a-f]{32,200}$/.test(clean))
      throw new Error("token must be the device token in hex")
    if (environment !== "development" && environment !== "production")
      throw new Error('environment must be "development" or "production"')
    if (sound !== undefined && !/^[\w.-]{1,64}$/.test(sound))
      throw new Error("sound must be a file name in the app")
    const devices = this.#apnsDevices
    const previous = devices.find(
      (item) =>
        item.token === clean ||
        (label !== undefined &&
          item.label === label &&
          item.bundleId === bundleId)
    )
    const device: StoredApnsDevice = {
      id: previous?.id ?? randomUUID(),
      token: clean,
      environment,
      addedAt: previous?.token === clean ? previous.addedAt : Date.now(),
      ...(label ? { label } : {}),
      ...(bundleId ? { bundleId } : {}),
      ...(sound ? { sound } : {}),
    }
    this.#data.apns = [
      ...devices.filter(
        (item) =>
          item.token !== clean &&
          !(
            label !== undefined &&
            item.label === label &&
            item.bundleId === bundleId
          )
      ),
      device,
    ]
    this.#save()
    return this.apnsDevices.find((item) => item.id === device.id)!
  }

  unregisterApns({ token, id }: { token?: string; id?: string }) {
    const clean = token?.trim().toLowerCase()
    const before = this.#apnsDevices.length
    this.#data.apns = this.#apnsDevices.filter(
      (item) => !(clean && item.token === clean) && !(id && item.id === id)
    )
    if (this.#data.apns.length === before) return false
    this.#save()
    return true
  }

  hasApns(token: string) {
    const clean = token.trim().toLowerCase()
    return this.#apnsDevices.some((item) => item.token === clean)
  }

  async send(notification: Notification, options: SendOptions = {}) {
    return (await this.sendDetailed(notification, options)).delivered
  }

  async sendDetailed(
    notification: Notification,
    options: SendOptions = {}
  ): Promise<SendResult> {
    const push = options.push ?? !this.isPushSilenced
    if (this.#pushNote && options.push === undefined)
      console.log(
        `[smith] notification ${push ? "pushed" : "in-app only"}: ${notification.title} (${this.#pushNote()})`
      )
    const [webPush, apns, ntfy] = await Promise.all([
      push
        ? this.#sendWebPush(notification)
        : Promise.resolve({ sent: 0, failed: 0, removed: 0 }),
      push
        ? this.#sendApns(notification)
        : Promise.resolve({ sent: 0, failed: 0, removed: 0, errors: [] }),
      options.ntfy === false || !push
        ? Promise.resolve({ sent: 0 })
        : this.#sendNtfy(notification),
    ])
    return {
      delivered: webPush.sent + apns.sent + ntfy.sent,
      webPush,
      apns,
      ntfy,
    }
  }

  async #sendWebPush(notification: Notification) {
    const payload = JSON.stringify(notification)
    let sent = 0
    let failed = 0
    const gone: string[] = []
    await Promise.all(
      this.#data.subscriptions.map(async (subscription) => {
        try {
          await this.#sendPush(subscription, payload, {
            vapidDetails: {
              subject: "https://smith.aliabbas.net",
              publicKey: this.#data.vapid.publicKey,
              privateKey: this.#data.vapid.privateKey,
            },
            TTL: 3600,
            ...(notification.tag
              ? { topic: notification.tag.replace(/[^\w-]/g, "").slice(0, 32) }
              : {}),
          })
          sent += 1
        } catch (error) {
          failed += 1
          const status = (error as { statusCode?: number }).statusCode
          if (status === 404 || status === 410) gone.push(subscription.endpoint)
          else {
            const raw = (error as { body?: unknown }).body
            const body =
              typeof raw === "string" ? raw : raw ? JSON.stringify(raw) : ""
            console.warn(
              `[smith] push failed: ${status ?? "no status"} from ${pushHost(subscription.endpoint)}${body ? `: ${body.trim().slice(0, 200)}` : ""}`
            )
          }
        }
      })
    )
    for (const endpoint of gone) this.unsubscribe(endpoint)
    return { sent, failed, removed: gone.length }
  }

  async #sendApns(notification: Notification) {
    const result = { sent: 0, failed: 0, removed: 0, errors: [] as string[] }
    const devices = [...this.#apnsDevices]
    if (!devices.length) return result
    const { config, status } = readApnsConfig(this.#dataDir)
    if (!config) {
      result.failed = devices.length
      result.errors.push(
        status.error
          ? `The hub cannot use its APNs key: ${status.error}`
          : "The hub has no APNs key. Run smith push apns --key-id <id> --key <AuthKey.p8>."
      )
      return result
    }
    const data: Record<string, unknown> = {
      ...(notification.machineId ? { machineId: notification.machineId } : {}),
      ...(notification.agentId ? { agentId: notification.agentId } : {}),
      ...(notification.url ? { url: notification.url } : {}),
      ...(notification.tag ? { tag: notification.tag } : {}),
      ...(notification.level ? { level: notification.level } : {}),
    }
    const threadId = notification.agentId
      ? `${notification.machineId ?? "local"}:${notification.agentId}`
      : undefined
    const gone: string[] = []
    await Promise.all(
      devices.map(async (device) => {
        const sent = await this.#apns.send(config, device, {
          title: notification.title,
          body: notification.body,
          data,
          ...(notification.tag ? { collapseId: notification.tag } : {}),
          ...(threadId ? { threadId } : {}),
          ...(typeof notification.badge === "number"
            ? { badge: notification.badge }
            : {}),
        })
        if (sent.ok) {
          result.sent += 1
          return
        }
        result.failed += 1
        if (sent.gone) {
          gone.push(device.token)
          return
        }
        const line = `${sent.status ?? "no status"} from ${sent.host}${sent.reason ? `: ${sent.reason}` : ""}`
        result.errors.push(line)
        console.warn(`[smith] APNs push failed: ${line}`)
      })
    )
    for (const token of gone) this.unregisterApns({ token })
    result.removed = gone.length
    return result
  }

  async #sendNtfy(
    notification: Notification
  ): Promise<{ sent: number; error?: string }> {
    const ntfy = this.#ntfyUrl().trim()
    if (!ntfy) return { sent: 0 }
    try {
      const response = await fetch(ntfy, {
        method: "POST",
        body: notification.body,
        headers: {
          Title: headerText(notification.title),
          ...(notification.url ? { Click: notification.url } : {}),
          ...(notification.level === "error" ? { Priority: "high" } : {}),
        },
        signal: AbortSignal.timeout(10_000),
      })
      if (response.ok) return { sent: 1 }
      return { sent: 0, error: `ntfy answered ${response.status}` }
    } catch (error) {
      console.warn("[smith] ntfy failed:", (error as Error).message)
      return { sent: 0, error: (error as Error).message }
    }
  }

  close() {
    this.#apns.close()
  }
}

function headerText(text: string) {
  return /^[\x20-\x7e]*$/.test(text)
    ? text
    : `=?UTF-8?B?${Buffer.from(text).toString("base64")}?=`
}

function pushHost(endpoint: string) {
  try {
    return new URL(endpoint).host
  } catch {
    return "an unknown push service"
  }
}
