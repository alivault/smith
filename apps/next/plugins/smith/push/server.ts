import { join } from "node:path"
import {
  contribute,
  forbidden,
  invalid,
  untilAborted,
  type Context,
  type FacetHost,
  type PiRoamPrincipal,
  type Reference,
} from "@earendil-works/pi-roam/v1"
import {
  admitOwner,
  People,
  ServerRuntime,
} from "@earendil-works/pi-roam/v1/server"
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in"
import { testBody, type Phone } from "../notifications/phone.ts"
import { smith } from "../plugin.ts"
import { Push } from "./contract.ts"
import { webpush } from "./library.ts"
import type { Kind } from "../notifications/words.ts"
import {
  bind,
  current,
  payload,
  type Pushed,
  valid,
  type Binding,
} from "./policy.ts"
import { read, save, type Store } from "./store.ts"

// A credential-free sanity check for the launcher-bundled module.
if (
  typeof webpush.sendNotification !== "function" ||
  typeof webpush.generateVAPIDKeys !== "function"
)
  throw new Error("Missing Web Push support")

async function membership(
  people: Reference<typeof People>,
  signs: Reference<typeof SignIns>,
  ctx: Context
) {
  const { person } = await people.owner({}, ctx)
  const live = new Set<string>()
  let after: string | undefined
  do {
    const page = await signs.rows.ofPersonByLastUse.page(
      { person },
      100,
      ctx,
      after === undefined ? {} : { after }
    )
    for (const row of page.items)
      if (
        row.kind === "browser" &&
        row.principal.kind === "person" &&
        row.principal.person === person &&
        row.principal.signIn === row.signIn
      )
        live.add(row.signIn)
    after = page.next
  } while (after !== undefined)
  return { person, live }
}

// Only remove the failed binding, never a replacement registered in flight.
async function send(
  path: string,
  row: Binding,
  vapid: Store["vapid"],
  { message, topic }: Pushed,
  ctx: Context
) {
  try {
    const { endpoint, p256dh, auth } = row
    // web-push 3.6.7 issues one HTTPS request and rejects all non-2xx
    // responses, including redirects. No caller-supplied headers or proxy.
    await webpush.sendNotification(
      { endpoint, keys: { auth, p256dh } },
      message,
      {
        // An hour, for a phone that is offline.
        TTL: 3600,
        topic,
        timeout: 5000,
        vapidDetails: { ...vapid, subject: "https://smith.aliabbas.net" },
      }
    )
    return true
  } catch (error) {
    if (ctx.abortSignal?.aborted) return
    const code = (error as { statusCode?: number })?.statusCode
    if (code !== 404 && code !== 410)
      return console.warn("Smith: Web Push failed")
    const data = read(path)
    if (!data) return
    const rows = data.rows.filter(
      (old) =>
        old.endpoint !== row.endpoint ||
        old.signIn !== row.signIn ||
        old.person !== row.person ||
        old.auth !== row.auth ||
        old.p256dh !== row.p256dh
    )
    if (rows.length !== data.rows.length) save(path, { ...data, rows })
  }
}

export function servePush(
  host: FacetHost<PiRoamPrincipal>,
  settings: (dir: string) => Phone
) {
  let publish: ((message: Pushed) => void) | undefined
  const file = (dir: string) => join(dir, "smith-push.json")
  host.serve(
    Push,
    (_args, _principal, _admitted, self) => {
      const runtime = self.registry(ServerRuntime)
      const people = self.get(People, {})
      const signs = self.get(SignIns, {})
      // Remote objects are keyed by person, NOT by sign-in. Authenticate
      // each invocation independently, including status and disable.
      async function access(ctx: Context, caller: PiRoamPrincipal | undefined) {
        if (caller?.kind !== "person" || !caller.signIn)
          throw forbidden("Browser sign-in required")
        const { person, live } = await membership(people, signs, ctx)
        ctx.abortSignal?.throwIfAborted()
        if (person !== caller.person || !live.has(caller.signIn))
          throw forbidden("Owner browser sign-in required")
        return {
          path: file(runtime.value.dataDir),
          person,
          signIn: caller.signIn,
        }
      }
      return {
        phone: async (_, ctx) => {
          await access(ctx, ctx.principal)
          return settings(runtime.value.dataDir).status()
        },
        setPhone: async ({ setting, value }, ctx) => {
          await access(ctx, ctx.principal)
          return settings(runtime.value.dataDir).set(setting, value)
        },
        testPhone: async ({ channel, confirmed }, ctx) => {
          const { path, person, signIn } = await access(ctx, ctx.principal)
          if (confirmed !== true) throw forbidden("Test requires confirmation")
          // Never use the automatic fan-out path. Tests bypass quiet time,
          // not opt-in, and cannot carry custom text or a destination.
          if (channel === "ntfy")
            return {
              accepted: await settings(runtime.value.dataDir).notify(
                testBody,
                ctx.abortSignal
              ),
            }
          const data = read(path)
          const row = data?.rows.find(
            (r) => r.person === person && r.signIn === signIn
          )
          if (!data || !row) return { accepted: false }
          const message = {
            message: JSON.stringify({ title: "Smith", body: testBody }),
            topic: "smith-test",
          }
          return {
            accepted:
              (await send(path, row, data.vapid, message, ctx)) === true,
          }
        },
        status: async ({ endpoint }, ctx) => {
          const { path, person, signIn } = await access(ctx, ctx.principal)
          const data = read(path)
          const row = data?.rows.find(
            (row) => row.person === person && row.signIn === signIn
          )
          return {
            publicKey: data?.vapid.publicKey ?? "",
            enabled: row?.endpoint === endpoint,
            registered: !!row,
          }
        },
        prepare: async (_args, ctx) => {
          const { path } = await access(ctx, ctx.principal)
          const data = read(path)
          if (data) return { publicKey: data.vapid.publicKey }
          const vapid = webpush.generateVAPIDKeys()
          save(path, { vapid, rows: [] })
          return { publicKey: vapid.publicKey }
        },
        enable: async ({ endpoint, auth, p256dh, publicKey }, ctx) => {
          const { path, person, signIn } = await access(ctx, ctx.principal)
          const data = read(path)
          const row = { endpoint, auth, p256dh, person, signIn }
          if (!data || publicKey !== data.vapid.publicKey || !valid(row))
            throw invalid("args", "Unsupported push subscription")
          save(path, { ...data, rows: bind(data.rows, row) })
          return null
        },
        disable: async (_args, ctx) => {
          const { path, person, signIn } = await access(ctx, ctx.principal)
          const data = read(path)
          if (data)
            save(path, {
              ...data,
              rows: data.rows.filter(
                (row) => row.person !== person || row.signIn !== signIn
              ),
            })
          return null
        },
      }
    },
    { admit: admitOwner }
  )
  contribute(host, smith.id("web-push"), (self) => {
    const runtime = self.registry(ServerRuntime)
    const people = self.get(People, {})
    const signs = self.get(SignIns, {})
    const changes = self.list("push-sign-ins", signs.people)
    self.onLive(async (ctx) => {
      const path = file(runtime.value.dataDir)
      async function reconcile(message?: Pushed) {
        try {
          const data = read(path)
          if (!data?.rows.length) return
          const { person, live } = await membership(people, signs, ctx)
          if (ctx.abortSignal?.aborted) return
          // Don't overwrite concurrent changes, or deliver to a subscription
          // disabled or replaced while we checked the sign-ins.
          if (JSON.stringify(data) !== JSON.stringify(read(path))) return
          const rows = current(data.rows, person, live)
          if (rows.length !== data.rows.length) save(path, { ...data, rows })
          if (message)
            await Promise.all(
              rows.map((row) => send(path, row, data.vapid, message, ctx))
            )
        } catch {
          if (!ctx.abortSignal?.aborted)
            console.warn("Smith: Web Push unavailable")
        }
      }
      const watch = await changes.value.watch(ctx)
      try {
        watch.start(() => reconcile())
        publish = (message) => void reconcile(message)
        await untilAborted(ctx)
      } finally {
        publish = undefined
        await watch.stop()
      }
    })
  })
  return (kind: Kind, about: { session: string; name: string }) =>
    publish?.(payload(kind, about))
}
