import {
  allow,
  checkValue,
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
import {
  BrowserWorker,
  type Scope,
  type Frame,
  maxBytes,
  uuid,
  validControl,
  type Control,
  WorkerControl,
} from "./contract.ts"

export type BrowserView = (
  id: string,
  signal?: AbortSignal
) => Promise<{ generation: string; image?: string; frame?: string } | undefined>
export type BrowserControl = (
  id: string,
  request: Control,
  signIn: string,
  signal?: AbortSignal
) => Promise<void>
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
export async function readFrame(
  open: OpenHarness,
  scope: Scope,
  current: () => boolean,
  view: BrowserView,
  generation: string | undefined,
  ctx: Context
): Promise<Frame | null> {
  const shot = await scoped(open, scope, current, ctx, (id) =>
    view(id, ctx.abortSignal)
  )
  if (
    !shot ||
    checkValue(uuid, shot.generation) !== undefined ||
    (shot.frame !== undefined && checkValue(uuid, shot.frame) !== undefined) ||
    (generation !== undefined && generation !== shot.generation)
  )
    return null
  const { image } = shot
  if (image === undefined) return { generation: shot.generation }
  if (typeof image !== "string" || image.length > 4 * Math.ceil(maxBytes / 3))
    return null
  const buffer = Buffer.from(image, "base64")
  if (
    buffer.length > maxBytes ||
    buffer.length < 4 ||
    buffer[0] !== 255 ||
    buffer[1] !== 216 ||
    buffer.at(-2) !== 255 ||
    buffer.at(-1) !== 217 ||
    buffer.toString("base64") !== image
  )
    return null
  // Copy exactly the image, not the Node buffer's underlying pooled storage.
  return {
    generation: shot.generation,
    ...(shot.frame !== undefined ? { frame: shot.frame } : {}),
    jpeg: new Uint8Array(buffer),
  }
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
export function serveBrowserViewWorker(
  host: FacetHost<PiRoamPrincipal>,
  view: BrowserView,
  control: BrowserControl
) {
  host.serve(
    BrowserWorker,
    (scope, _principal, _admitted, self) => {
      const harness = self.registry(SessionHarness),
        settings = self.registry(SessionSettings),
        runtime = self.registry(WorkerRuntime)
      return {
        async control(input, ctx) {
          if (
            ctx.principal?.kind !== "server" ||
            checkValue(WorkerControl, input) !== undefined ||
            !validControl(input.request)
          )
            throw changed()
          const open = await until(harness, (v) => v !== undefined, ctx)
          const known = await until(settings, (v) => v !== undefined, ctx)
          if (!open || !known?.known) throw changed()
          const current = () =>
            settings.value === known &&
            harness.value === open &&
            known.main === scope.conversation &&
            inSession(scope, runtime.value.session, known)
          try {
            await scoped(open, scope, current, ctx, (id) =>
              control(id, input.request, input.signIn, ctx.abortSignal)
            )
            return null
          } catch {
            // Never retry a possibly-applied input or forward child diagnostics.
            throw changed()
          }
        },
        async capture({ generation }, ctx) {
          const open = await until(harness, (v) => v !== undefined, ctx)
          const known = await until(settings, (v) => v !== undefined, ctx)
          if (!open || !inSession(scope, runtime.value.session, known))
            throw changed()
          return readFrame(
            open,
            scope,
            () =>
              settings.value === known &&
              harness.value === open &&
              runtime.value.session === scope.session,
            view,
            generation,
            ctx
          )
        },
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
