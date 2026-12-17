/**
 * Notifications to the user's devices: Web Push (VAPID) to browsers that
 * subscribed in the settings, APNs to the native iOS app (see apns.ts), and
 * optionally an ntfy topic URL.
 *
 * Keys, subscriptions, and iOS devices live in `<data>/push.json`. Browsers allow Web Push
 * only on HTTPS or localhost; over Tailscale, use Tailscale Serve for HTTPS.
 * On iOS, the web app must be on the home screen.
 */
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
  /** A short name for the device, for example "Chrome on Linux". */
  label?: string
  /** The page origin that subscribed, for example "http://localhost:3141". */
  origin?: string
  /** The full user agent. It identifies the browser across origins. */
  userAgent?: string
  /** The browser said that it runs on a phone or a tablet. */
  mobile?: boolean
}

type StoredApnsDevice = {
  /** A random ID, so that the web can remove a device without its token. */
  id: string
  token: string
  environment: ApnsEnvironment
  addedAt: number
  /** A short name, for example "Ali's iPhone". */
  label?: string
  bundleId?: string
  /** The sound file in the app (e.g. "smile.caf"), "default", or "none". */
  sound?: string
}

type PushFile = {
  vapid: { publicKey: string; privateKey: string }
  subscriptions: StoredSubscription[]
  /** The devices of the native iOS app. */
  apns?: StoredApnsDevice[]
}

/** An iOS device as the API shows it: never the full token. */
export type ApnsDevice = {
  id: string
  label?: string
  environment: ApnsEnvironment
  bundleId?: string
  sound?: string
  addedAt: number
  /** The last 6 characters of the device token. */
  tokenSuffix: string
}

export type ApnsRegistration = {
  token: string
  environment: ApnsEnvironment
  label?: string
  bundleId?: string
  sound?: string
}

/** The result of one send, for each channel. */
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
  /** The browser runs on a phone or a tablet. */
  mobile?: boolean
}

/** The options of one send. */
export type SendOptions = {
  /** False skips ntfy, for example for a remote machine that has its own. */
  ntfy?: boolean
  /**
   * False skips the channels that go to a phone or a tablet: APNs, the Web
   * Push subscriptions of phones and tablets, and ntfy. True sends to them
   * always (a test notification). Without it, the notifier asks its
   * `silencePhones` option: true while the user works at a computer.
   */
  phones?: boolean
}

const MOBILE_USER_AGENT = /iPhone|iPad|iPod|Android|Mobile|\biOS\b/

/**
 * Whether a subscription is on a phone or a tablet. Newer browsers say so
 * when they subscribe. For older entries, the user agent or the label tells.
 * iPadOS Safari sends the user agent of a Mac, so only the flag finds it.
 */
export function isMobileSubscription(item: {
  mobile?: boolean
  userAgent?: string
  label?: string
}) {
  if (typeof item.mobile === "boolean") return item.mobile
  return MOBILE_USER_AGENT.test(item.userAgent ?? item.label ?? "")
}

/**
 * Whether a stored subscription comes from the browser with this user agent.
 * Older entries kept only the first 80 characters of the user agent as label.
 */
function sameBrowser(item: StoredSubscription, userAgent: string) {
  if (item.userAgent) return item.userAgent === userAgent
  return !item.origin && item.label === userAgent.slice(0, 80)
}

export type Notification = {
  title: string
  body: string
  /** The page to open when the user clicks the notification. */
  url?: string
  /** Replaces an earlier notification with the same tag. */
  tag?: string
  level?: "info" | "success" | "warning" | "error"
  /** The machine of the agent: "local" for the hub's own agents. */
  machineId?: string
  /** The agent to open. */
  agentId?: string
  /** The app icon badge; only when Smith has a count. */
  badge?: number
}

type PushSender = typeof webpush.sendNotification

export type NotifierOptions = {
  /** Replaces Web Push delivery, for tests. */
  sendPush?: PushSender
  /** The APNs sender; tests give one with a local APNs server. */
  apns?: ApnsSender
  /**
   * Whether to skip phones and tablets now (see `SendOptions.phones`). The
   * server asks the setting and the presence of a computer (presence.ts).
   */
  silencePhones?: () => boolean
}

export class Notifier {
  readonly #file: string
  readonly #ntfyUrl: () => string
  readonly #sendPush: PushSender
  readonly #dataDir: string
  readonly #apns: ApnsSender
  readonly #silencePhones: () => boolean
  #data: PushFile

  /** A function as third argument replaces Web Push delivery, for tests. */
  constructor(
    dataDir: string,
    ntfyUrl: () => string,
    options: NotifierOptions | PushSender = {}
  ) {
    const { sendPush, apns, silencePhones } =
      typeof options === "function" ? { sendPush: options } : options
    this.#dataDir = dataDir
    this.#file = join(dataDir, "push.json")
    this.#ntfyUrl = ntfyUrl
    this.#sendPush =
      sendPush ?? ((...args) => webpush.sendNotification(...args))
    this.#apns = apns ?? new ApnsSender()
    this.#silencePhones = silencePhones ?? (() => false)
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
    } catch {
      // Make new keys below.
    }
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

  /**
   * Add a subscription. A browser keeps one subscription for each origin
   * (localhost, a dev port, a Tailscale URL), and each one shows its own
   * notification. So a new subscription replaces the older ones from the
   * same browser: the same user agent.
   */
  subscribe(
    subscription: PushSubscription,
    { label, origin, userAgent, mobile }: SubscribeOptions = {}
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
        ...(typeof mobile === "boolean" ? { mobile } : {}),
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

  // -------------------------------------------------------------------------
  // APNs: the native iOS app

  /** The APNs config as the API may show it (never the key). */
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

  /**
   * Add an iOS device. It replaces the same token, and the device with the
   * same label and bundle ID: iOS can give the app a new token.
   */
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

  /** Remove an iOS device by its token or its ID; true if it was there. */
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

  /** Send to every device (see `SendOptions`); returns how many received it. */
  async send(notification: Notification, options: SendOptions = {}) {
    return (await this.sendDetailed(notification, options)).delivered
  }

  /** Like `send`, with the counts and errors of each channel. */
  async sendDetailed(
    notification: Notification,
    options: SendOptions = {}
  ): Promise<SendResult> {
    const phones = options.phones ?? !this.#silencePhones()
    const [webPush, apns, ntfy] = await Promise.all([
      this.#sendWebPush(notification, phones),
      phones
        ? this.#sendApns(notification)
        : Promise.resolve({ sent: 0, failed: 0, removed: 0, errors: [] }),
      options.ntfy === false || !phones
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

  async #sendWebPush(notification: Notification, phones: boolean) {
    const payload = JSON.stringify(notification)
    let sent = 0
    let failed = 0
    const gone: string[] = []
    const subscriptions = phones
      ? this.#data.subscriptions
      : this.#data.subscriptions.filter((item) => !isMobileSubscription(item))
    await Promise.all(
      subscriptions.map(async (subscription) => {
        try {
          await this.#sendPush(subscription, payload, {
            vapidDetails: {
              // Apple's push service refuses a subject with localhost
              // (403 BadJwtToken), so use the project's public site.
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
          Title: notification.title.replace(/[^\x20-\x7e]/g, "?"),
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

/** The host of a push endpoint, for logs: the endpoint itself is a secret. */
function pushHost(endpoint: string) {
  try {
    return new URL(endpoint).host
  } catch {
    return "an unknown push service"
  }
}
