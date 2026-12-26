import {
  allow,
  constant,
  type Context,
  deny,
  type FacetHost,
  forbidden,
  type PiRoamPrincipal,
  until,
} from "@earendil-works/pi-roam/v1"
import { conversationId } from "@earendil-works/pi-roam/v1/harness"
import { WorkerRuntime } from "@earendil-works/pi-roam/v1/worker"
import {
  type OpenHarness,
  SessionHarness,
  SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness"
import type { BrowserPool } from "../manager.ts"
import { BrowserWorker, type Scope } from "./contract.ts"

const changed = () => forbidden("The agent browser is no longer available.")

async function scoped<T>(
  open: OpenHarness,
  scope: Scope,
  current: () => boolean,
  ctx: Context,
  call: (id: string) => Promise<T>
) {
  const id = conversationId(scope.conversation)
  function check() {
    ctx.abortSignal?.throwIfAborted()
    if (
      open.closing ||
      !current() ||
      !Number.isSafeInteger(id) ||
      id < 1 ||
      String(id) !== scope.conversation
    )
      throw changed()
  }
  async function location() {
    check()
    const here = await open.location(scope.conversation, ctx)
    check()
    if (here?.machine !== scope.machine) throw changed()
  }
  await location()
  check()
  const result = await call(String(id))
  await location()
  check()
  return result
}
export function inSession(
  scope: Scope,
  session: Scope["session"],
  settings: SessionSettings | null | undefined
) {
  if (session !== scope.session || !settings?.known || settings.ended)
    return false
  const chosen = settings.conversations.get(scope.conversation)
  return (
    !chosen?.archived &&
    (settings.main === scope.conversation || chosen !== undefined)
  )
}
type Asked = Context & { principal?: PiRoamPrincipal | undefined }

export function serveBrowserViewWorker(
  host: FacetHost<PiRoamPrincipal>,
  pool: BrowserPool
) {
  host.serve(
    BrowserWorker,
    (scope, _principal, _admitted, self) => {
      const harness = self.registry(SessionHarness),
        settings = self.registry(SessionSettings),
        runtime = self.registry(WorkerRuntime)
      async function here<T>(ctx: Asked, call: (id: string) => Promise<T>) {
        if (ctx.principal?.kind !== "server") throw changed()
        const open = await until(harness, (v) => v !== undefined, ctx)
        await until(settings, (v) => v !== undefined, ctx)
        if (!open) throw changed()
        return scoped(
          open,
          scope,
          () =>
            harness.value === open &&
            inSession(scope, runtime.value.session, settings.value),
          ctx,
          call
        )
      }
      return {
        next: (seen, ctx) =>
          here(ctx, async (id) => {
            const { picture, ...news } = await pool.next(
              id,
              seen,
              ctx.abortSignal
            )
            if (!picture) return news
            const { data, ...rest } = picture
            // A copy: the wire may not get the memory Node shares.
            const jpeg = new Uint8Array(Buffer.from(data, "base64"))
            return { ...news, picture: { ...rest, jpeg } }
          }),
        act: ({ events }, ctx) =>
          here(ctx, async (id) => {
            pool.act(id, events)
            return null
          }),
        copy: ({ cut }, ctx) => here(ctx, (id) => pool.copy(id, cut)),
      }
    },
    {
      admit: (_, principal) =>
        constant(
          principal.kind === "server"
            ? allow({})
            : deny("Agent browser: server only")
        ),
    }
  )
}
