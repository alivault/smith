import { createHmac, timingSafeEqual } from "node:crypto"
import { createServer, type Server } from "node:http"

export const WEBHOOK_PATH = "/linear/webhook"
const MAX_BODY_BYTES = 2 * 1024 * 1024
export const MAX_WEBHOOK_AGE_MS = 60_000

export type WebhookCheck =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; status: number; reason: string }

export function verifyWebhook(
  rawBody: Buffer,
  signature: string | undefined,
  secret: string,
  now = Date.now()
): WebhookCheck {
  if (!secret) return { ok: false, status: 503, reason: "No signing secret" }
  if (!signature || !/^[0-9a-f]+$/i.test(signature))
    return { ok: false, status: 401, reason: "No signature" }
  const expected = createHmac("sha256", secret).update(rawBody).digest()
  const given = Buffer.from(signature, "hex")
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return { ok: false, status: 401, reason: "Bad signature" }
  let payload: Record<string, unknown>
  try {
    payload = JSON.parse(rawBody.toString("utf8")) as Record<string, unknown>
  } catch {
    return { ok: false, status: 400, reason: "Body is not JSON" }
  }
  const timestamp = payload.webhookTimestamp
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp))
    return { ok: false, status: 400, reason: "No webhook timestamp" }
  if (Math.abs(now - timestamp) > MAX_WEBHOOK_AGE_MS)
    return { ok: false, status: 401, reason: "Old webhook timestamp" }
  return { ok: true, payload }
}

export function signWebhook(body: string, secret: string) {
  return createHmac("sha256", secret).update(body).digest("hex")
}

export type WebhookListenerStatus = {
  listening: boolean
  port: number
  error?: string
  lastEventAt?: number
  lastRejected?: { at: number; reason: string }
}

export class WebhookListener {
  readonly #secret: () => string | undefined
  readonly #onEvent: (payload: Record<string, unknown>) => void
  readonly #host: string
  #server: Server | undefined
  #status: WebhookListenerStatus = { listening: false, port: 0 }

  constructor(options: {
    secret: () => string | undefined
    onEvent: (payload: Record<string, unknown>) => void
    host?: string
  }) {
    this.#secret = options.secret
    this.#onEvent = options.onEvent
    this.#host = options.host ?? "127.0.0.1"
  }

  status(): WebhookListenerStatus {
    return { ...this.#status }
  }

  get port() {
    return this.#status.port
  }

  async listen(port: number) {
    if (this.#server && this.#status.port === port && this.#status.listening)
      return
    await this.close()
    const server = createServer((request, response) => {
      const done = (status: number, text: string) => {
        response.writeHead(status, {
          "content-type": "text/plain; charset=utf-8",
          "cache-control": "no-store",
        })
        response.end(text)
      }
      const path = new URL(request.url ?? "/", "http://localhost").pathname
      if (path !== WEBHOOK_PATH) return done(404, "Not found")
      if (request.method !== "POST") return done(405, "Method not allowed")
      const chunks: Buffer[] = []
      let size = 0
      let tooLarge = false
      request.on("data", (chunk: Buffer) => {
        size += chunk.length
        if (size > MAX_BODY_BYTES) {
          tooLarge = true
          request.destroy()
          return
        }
        chunks.push(chunk)
      })
      request.on("end", () => {
        if (tooLarge) return
        const signature = request.headers["linear-signature"]
        const check = verifyWebhook(
          Buffer.concat(chunks),
          Array.isArray(signature) ? signature[0] : signature,
          this.#secret() ?? ""
        )
        if (!check.ok) {
          this.#status.lastRejected = { at: Date.now(), reason: check.reason }
          return done(check.status, check.reason)
        }
        this.#status.lastEventAt = Date.now()
        done(200, "ok")
        setImmediate(() => {
          try {
            this.#onEvent(check.payload)
          } catch (error) {
            console.error("[smith] Linear webhook failed:", error)
          }
        })
      })
      request.on("error", () => undefined)
    })
    server.requestTimeout = 10_000
    this.#server = server
    this.#status = { listening: false, port }
    await new Promise<void>((resolve) => {
      server.once("error", (error) => {
        this.#status = {
          listening: false,
          port,
          error: error instanceof Error ? error.message : String(error),
        }
        resolve()
      })
      server.listen(port, this.#host, () => {
        const address = server.address()
        this.#status = {
          listening: true,
          port: address && typeof address === "object" ? address.port : port,
        }
        resolve()
      })
    })
  }

  async close() {
    const server = this.#server
    this.#server = undefined
    this.#status = { ...this.#status, listening: false }
    if (!server?.listening) return
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}
