// Adapted from Smith's linear-webhook.ts and linear-sessions.ts. No proxy,
// public routes or automatic startup. Only agent session events reach the bridge.
import { createHmac, timingSafeEqual } from "node:crypto"
import { validId } from "./store.mjs"
import { loopback, reply } from "./http.mjs"

export const WEBHOOK_PATH = "/linear/webhook"
const maxBody = 2 * 1024 * 1024
export function verifyWebhook(raw, signature, secret, now = Date.now()) {
  if (
    !secret ||
    !Buffer.isBuffer(raw) ||
    raw.length > maxBody ||
    typeof signature !== "string" ||
    !/^[a-f\d]{64}$/i.test(signature)
  )
    return
  const mac = createHmac("sha256", secret).update(raw).digest()
  if (!timingSafeEqual(mac, Buffer.from(signature, "hex"))) return
  try {
    const data = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(raw)
    )
    if (
      Number.isSafeInteger(data?.webhookTimestamp) &&
      Math.abs(now - data.webhookTimestamp) <= 60000
    )
      return data
  } catch {
    /* untrusted body */
  }
}
export function parseSessionEvent(data, account) {
  const session = data?.agentSession,
    activity = data?.agentActivity
  if (
    data?.type !== "AgentSessionEvent" ||
    !["created", "prompted"].includes(data.action) ||
    !validId(session?.id)
  )
    return
  for (const key of ["appUserId", "organizationId"]) {
    if (
      !validId(account?.[key]) ||
      (data[key] ?? session[key]) !== account[key] ||
      (session[key] != null && session[key] !== account[key])
    )
      return
  }
  if (
    activity?.signal != null &&
    activity.signal !== "stop" &&
    activity.signal !== ""
  )
    return
  if (
    session.issueId &&
    session.issue?.id &&
    session.issueId !== session.issue.id
  )
    return
  const issueId = session.issueId ?? session.issue?.id ?? ""
  const activityId = activity?.id ?? ""
  const body = activity?.content?.body ?? activity?.body ?? "",
    comment = session.comment?.body ?? ""
  if (
    ((data.action === "created" || issueId !== "") && !validId(issueId)) ||
    ((data.action === "prompted" || activityId !== "") &&
      !validId(activityId)) ||
    [body, comment].some((s) => typeof s !== "string" || s.length > 16000)
  )
    return
  return {
    action: data.action,
    sessionId: session.id,
    appUserId: account.appUserId,
    organizationId: account.organizationId,
    issueId,
    identifier: validId(session.issue?.identifier)
      ? session.issue.identifier
      : "",
    activityId,
    body,
    comment,
    signal: activity?.signal === "stop" ? "stop" : "",
  }
}

export async function listen(storage, onEvent, onInvalidated, makeServer) {
  const settings = storage.config(),
    account = storage.current()
  if (
    !account ||
    account.clientId !== settings?.clientId ||
    !settings.webhookPort ||
    !settings.webhookSecret ||
    typeof onEvent !== "function"
  )
    throw new Error(
      "Linear needs an account and explicit webhookPort and webhookSecret."
    )
  const seen = new Map()
  let timer,
    closing,
    pending = 0
  function close() {
    clearInterval(timer)
    return (closing ??= server.close())
  }
  function active() {
    if (closing) return false
    try {
      const current = storage.current()
      if (
        current?.install === account.install &&
        current.organizationId === account.organizationId &&
        current.appUserId === account.appUserId &&
        current.clientId === account.clientId &&
        JSON.stringify(storage.config()) === JSON.stringify(settings)
      )
        return true
    } catch {
      /* Logout, replacement or loss of file ownership stops delivery. */
    }
    void close()
    Promise.resolve()
      .then(() => onInvalidated?.())
      .catch(() => {})
    return false
  }
  const server = await loopback(
    settings.webhookPort,
    (req, res) => {
      if (req.url !== WEBHOOK_PATH || req.method !== "POST")
        return reply(res, 404)
      if (!active()) return reply(res, 503)
      if (Number(req.headers["content-length"]) > maxBody)
        return reply(res, 413)
      let size = 0
      const chunks = []
      req.on("error", () => {})
      req.on("data", (chunk) => {
        if (size > maxBody) return
        size += chunk.length
        if (size > maxBody) return reply(res, 413)
        chunks.push(chunk)
      })
      req.on("end", () => {
        if (size > maxBody) return
        if (!active()) return reply(res, 503)
        const signature = req.headers["linear-signature"]
        const now = Date.now()
        const data = verifyWebhook(
          Buffer.concat(chunks),
          signature,
          settings.webhookSecret,
          now
        )
        if (!data) return reply(res, 401)
        const event = parseSessionEvent(data, account)
        if (!event) return reply(res, 204)
        for (const [key, until] of seen) if (until < now) seen.delete(key)
        const key = signature.toLowerCase()
        if (seen.has(key)) return reply(res, 200)
        if (seen.size >= 1024 || pending >= 32) return reply(res, 503)
        seen.set(key, data.webhookTimestamp + 60000)
        pending++
        // Let the bridge claim the event synchronously before acknowledgement,
        // but never await human approval, network calls or model output here.
        try {
          Promise.resolve(onEvent(event))
            .catch(() =>
              console.warn("Smith Next: Linear event handler failed.")
            )
            .finally(() => {
              pending--
            })
        } catch {
          pending--
          seen.delete(key)
          return reply(res, 503)
        }
        reply(res, 200)
      })
    },
    makeServer
  )
  timer = setInterval(active, 5000)
  timer.unref()
  if (!active()) throw new Error("Linear configuration changed.")
  return { port: server.port, close, active }
}
