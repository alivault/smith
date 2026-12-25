import { ToolButton } from "../../ui/toolbar.tsx"
import { Button } from "../../ui/button.tsx"
import {
  MonitorIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  ArrowDownIcon,
} from "../../ui/icons.ts"
import {
  type FacetSelf,
  type Reference,
  withAbortSignal,
} from "@earendil-works/pi-roam/v1"
import {
  command,
  ComputerIcon,
  plugin,
  useAction,
  useCommand,
  useHeld,
} from "@earendil-works/pi-roam/v1/web"
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions"
import {
  sidePart,
  type SideCommandsProps,
  type SidePartProps,
} from "@earendil-works/pi-roam/v1/web/transcript"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { smith } from "../../plugin.ts"
import { BrowserPane, type Control, type Scope } from "./contract.ts"
import { watch } from "./watch.ts"
import styles from "./view.module.css"

const labels = smith.messages(
  { en: { title: "Agent browser", open: "Open agent browser view" } },
  "browser-view"
)
export const BrowserViewPane = plugin(smith.name).sidePart<undefined>(
  "agent-browser-view"
)
const show = {
  id: smith.id("open-agent-browser-view"),
  title: labels.message("open"),
  icon: ComputerIcon,
}
function Commands({ open }: SideCommandsProps<undefined>) {
  useCommand(show, () => open())
  return null
}
export function registerBrowserView(self: FacetSelf) {
  command(self, show)
  return {
    translations: labels.translations,
    part: sidePart({
      token: BrowserViewPane,
      title: labels.message("title"),
      icon: ComputerIcon,
      commands: Commands,
      component: Pane,
      keepMounted: false,
    }),
  }
}
function Pane({ session, conversation }: SidePartProps<undefined>) {
  const where = useConversationLocation(session, conversation)
  if (where.kind !== "ready" || !where.chosen)
    return (
      <p className={styles.note}>
        {where.kind === "loading"
          ? "Checking browser access…"
          : "No machine selected for this conversation."}
      </p>
    )
  const scope = { session, conversation, machine: where.chosen.machine }
  return <Scoped key={JSON.stringify([scope, where.key])} scope={scope} />
}
function Scoped({ scope }: { scope: Scope }) {
  const hold = useHeld(BrowserPane, scope, [])
  if (hold.kind !== "ready")
    return (
      <p className={styles.note}>
        {hold.kind === "loading"
          ? "Checking browser access…"
          : "Viewing requires an owner who can read this agent and use This device."}
      </p>
    )
  return <Viewer api={hold.held.plain} />
}

// Decode locally without a URL, DOM image source, shared state or storage.
// A decode can finish after the pane closes: never paint past cancellation.
async function paint(
  canvas: HTMLCanvasElement,
  jpeg: Uint8Array,
  signal: AbortSignal
) {
  const bitmap = await createImageBitmap(
    new Blob([new Uint8Array(jpeg)], { type: "image/jpeg" })
  )
  try {
    if (signal.aborted || document.hidden || !canvas.isConnected) return
    if (bitmap.width > 2048 || bitmap.height > 2048)
      throw new Error("Oversized frame")
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext("2d")
    if (!context) throw new Error("Canvas unavailable")
    context.drawImage(bitmap, 0, 0)
  } finally {
    bitmap.close()
  }
}
type Shot = { generation: string; frame: string; started: number }
type Visit = {
  stop: () => void
  shot?: Shot | undefined
  lease?: string | undefined
  expires?: ReturnType<typeof setTimeout> | undefined
}
const lost =
  "Control lost. An unreleased browser is discarded after two minutes, not returned to the agent."
const uncertain =
  "Couldn’t verify the action. It may have taken effect. Nothing was retried."
const prompts = {
  take: "Take control of this temporary Chrome browser? This pauses the browser tool, NOT the agent. All interactions are visible. Don’t enter secrets or use saved credentials. Release returns the browser to the agent. Without release, Chrome is discarded after two minutes. Hiding this view or disconnecting loses control.",
  release:
    "Return this browser to the agent? The agent can see and use the current page and any signed-in state.",
  discard:
    "Close and discard this temporary browser instead of returning it to the agent? This won’t undo actions already taken.",
}
// Display the original client-side cutoff, never a new lease on each frame.
function Countdown({ until }: { until: number }) {
  const [now, tick] = useState(() => performance.now())
  useEffect(() => {
    const id = setInterval(() => tick(performance.now()), 1000)
    return () => clearInterval(id)
  }, [])
  const seconds = Math.max(0, Math.ceil((until - now) / 1000))
  return (
    <span
      role="timer"
      aria-label="Time left to release browser"
      className={styles.time}
      data-warning={seconds <= 30 || undefined}
    >
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
  )
}
function Viewer({
  api,
}: {
  api: Pick<Reference<typeof BrowserPane>, "capture" | "control">
}) {
  const { overlap } = useAction()
  const write = useAction()
  const pane = useRef<HTMLElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const current = useRef<Visit>(undefined)
  const press = useRef<{ shot: Shot; x: number; y: number; rect: DOMRect }>(
    undefined
  )
  const [active, setActive] = useState(false)
  const [manual, setManual] = useState(false)
  const [zoom, setZoom] = useState(false)
  const stage = useRef<HTMLDivElement>(null)
  const [deadline, setDeadline] = useState<number>()
  useLayoutEffect(() => {
    const el = stage.current
    if (!el) return
    el.scrollLeft = zoom ? (el.scrollWidth - el.clientWidth) / 2 : 0
    el.scrollTop = zoom ? (el.scrollHeight - el.clientHeight) / 2 : 0
  }, [zoom])
  const [ready, setReady] = useState<Shot>()
  const [status, setStatus] = useState("")

  function cancel() {
    const visit = current.current
    current.current = undefined
    press.current = undefined
    clearTimeout(visit?.expires)
    visit?.stop()
  }
  function hide(message?: string) {
    const warning = current.current?.lease ? lost : ""
    cancel()
    setActive(false)
    setManual(false)
    setDeadline(undefined)
    setZoom(false)
    setReady(undefined)
    setStatus(message ?? warning)
  }
  useLayoutEffect(() => {
    hide()
    const leave = () => {
      if (current.current) hide()
    }
    const visibility = () => {
      if (document.hidden) leave()
    }
    document.addEventListener("visibilitychange", visibility)
    window.addEventListener("pagehide", leave)
    window.addEventListener("offline", leave)
    const observer = new IntersectionObserver((entries) => {
      if (entries.at(-1)?.isIntersecting === false) leave()
    })
    if (pane.current) observer.observe(pane.current)
    return () => {
      cancel()
      observer.disconnect()
      document.removeEventListener("visibilitychange", visibility)
      window.removeEventListener("pagehide", leave)
      window.removeEventListener("offline", leave)
    }
  }, [api])

  function observe(visit: Visit, previous?: Shot) {
    const target = canvas.current
    if (!target || document.hidden) return hide()
    setStatus("Waiting for a screenshot…")
    let started = 0
    visit.stop = watch({
      generation: previous?.generation,
      after: previous?.frame,
      async read(generation, signal) {
        // Invalidate synchronously, including any gesture spanning two shots.
        visit.shot = undefined
        press.current = undefined
        setReady(undefined)
        started = performance.now()
        const result = await overlap((ctx) =>
          api.capture(
            generation ? { generation } : {},
            withAbortSignal(signal, ctx)
          )
        )
        if (result.kind !== "done") throw new Error("View ended")
        return result.value
      },
      draw: (jpeg, signal) => paint(target, jpeg, signal),
      clear: () => {
        target.width = target.height = 0
      },
      status(message, ended, shot) {
        if (current.current !== visit) return
        if (ended) return hide(visit.lease ? `${message} ${lost}` : message)
        if (document.hidden) return hide()
        if (shot?.frame && target.width === 1280 && target.height === 800) {
          visit.shot = {
            generation: shot.generation,
            frame: shot.frame,
            started,
          }
          setReady(visit.shot)
        }
        setStatus(
          shot && visit.lease
            ? "You have control · Browser tool paused"
            : message
        )
      },
    })
  }
  function start() {
    if (current.current || document.hidden) return
    const visit: Visit = { stop: () => {} }
    current.current = visit
    setActive(true)
    observe(visit)
  }
  async function control(
    event: { isTrusted: boolean },
    action: Control["action"],
    point?: { x: number; y: number }
  ) {
    const visit = current.current
    if (
      !event.isTrusted ||
      !visit ||
      !ready ||
      ready !== visit.shot ||
      document.hidden ||
      write.pending
    )
      return
    if (action === "take" ? visit.lease : !visit.lease) return
    const finish = action === "release" || action === "discard"
    if ((action === "take" || finish) && !window.confirm(prompts[action]))
      return
    // The native confirmation can block timers longer than a frame is valid.
    if (current.current !== visit || ready !== visit.shot) return
    if (document.hidden || !pane.current?.getClientRects().length) return hide()
    if (!finish && performance.now() - ready.started > 8000) {
      visit.shot = undefined
      setReady(undefined)
      setStatus("Screenshot expired. Wait for a fresh one and try again.")
      return
    }
    const lease = visit.lease ?? crypto.randomUUID()
    const request: Control = {
      generation: ready.generation,
      lease,
      action,
      ...(!finish ? { frame: ready.frame } : {}),
      ...point,
    }
    visit.lease = lease
    visit.shot = undefined
    press.current = undefined
    setReady(undefined)
    visit.stop()
    setStatus("Waiting for the browser…")
    if (action === "take") {
      setDeadline(performance.now() + 120000)
      visit.expires = setTimeout(() => {
        if (current.current === visit)
          hide(
            "Control time limit reached. Check the browser before continuing."
          )
      }, 120000)
    }
    const controller = new AbortController()
    const timeout = setTimeout(() => {
      if (current.current === visit) hide(`${uncertain} ${lost}`)
    }, 10000)
    visit.stop = () => {
      clearTimeout(timeout)
      controller.abort()
    }
    const result = await write.run((ctx) =>
      api.control(request, withAbortSignal(controller.signal, ctx))
    )
    clearTimeout(timeout)
    if (current.current !== visit || controller.signal.aborted) return
    if (result.kind !== "done" || result.value !== null)
      return hide(`${uncertain} ${lost}`)
    if (action === "discard") return hide("Browser discarded.")
    if (action === "release") {
      clearTimeout(visit.expires)
      setDeadline(undefined)
      visit.lease = undefined
    }
    setManual(!!visit.lease)
    observe(visit, ready)
  }
  return (
    <section
      data-smith-ui=""
      ref={pane}
      className={styles.view}
      aria-label="Agent browser"
    >
      <header>
        <strong className="flex items-center gap-2 text-sm font-medium">
          <MonitorIcon className="size-4 text-muted-foreground" />
          Agent browser
        </strong>
        <Button
          size="sm"
          variant={active ? "outline" : "default"}
          type="button"
          onClick={(event) => {
            if (!event.isTrusted) return
            if (!active) return start()
            if (
              !current.current?.lease ||
              window.confirm(
                "Hide the browser and lose control? Unreleased Chrome will be discarded after two minutes."
              )
            )
              hide()
          }}
        >
          {active ? "Hide live browser" : "Show live browser"}
        </Button>
      </header>
      {(status || active) && (
        <div className={styles.info}>
          <span role="status">{status}</span>
          {manual && deadline !== undefined && <Countdown until={deadline} />}
          {active && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                press.current = undefined
                setZoom((value) => !value)
              }}
            >
              {zoom ? "Fit to pane" : "Actual size"}
            </Button>
          )}
        </div>
      )}
      {!active && (
        <p className={styles.note}>
          View this conversation’s temporary browser every few seconds.
          Screenshots may contain sensitive information. Viewing won’t launch a
          browser or control the page.
        </p>
      )}
      {active && (
        <div className={styles.tools}>
          {manual ? (
            <>
              <p>
                Click or tap the screenshot. The agent is still running. Don’t
                share secrets. Release before the timer ends or Chrome will be
                discarded.
              </p>
              <div
                role="group"
                aria-label="Browser navigation"
                className={styles.group}
              >
                {(
                  [
                    ["back", "Back", ArrowLeftIcon],
                    ["up", "Scroll up", ArrowUpIcon],
                    ["down", "Scroll down", ArrowDownIcon],
                  ] as const
                ).map(([action, label, Icon]) => (
                  <ToolButton
                    key={action}
                    label={label}
                    disabled={!ready || write.pending}
                    onClick={(e) => void control(e, action)}
                  >
                    <Icon />
                  </ToolButton>
                ))}
              </div>
              <div
                role="group"
                aria-label="End control"
                className={styles.group}
              >
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={!ready || write.pending}
                  onClick={(e) => void control(e, "discard")}
                >
                  Discard
                </Button>
                <Button
                  size="sm"
                  disabled={!ready || write.pending}
                  onClick={(e) => void control(e, "release")}
                >
                  Release
                </Button>
              </div>
            </>
          ) : (
            <Button
              variant="outline"
              size="sm"
              type="button"
              disabled={!ready || write.pending}
              onClick={(e) => void control(e, "take")}
            >
              Take control
            </Button>
          )}
        </div>
      )}
      <div
        ref={stage}
        className={styles.stage}
        hidden={!active}
        data-zoom={zoom || undefined}
        role="region"
        aria-label="Browser screenshot"
        tabIndex={zoom ? 0 : undefined}
      >
        <canvas
          width={0}
          height={0}
          ref={canvas}
          role="img"
          aria-label="Current agent browser screenshot"
          data-control={manual && ready ? "ready" : undefined}
          onPointerDown={(e) => {
            press.current = undefined
            if (
              e.isTrusted &&
              e.isPrimary &&
              e.button === 0 &&
              manual &&
              ready &&
              current.current?.shot === ready
            )
              press.current = {
                shot: ready,
                x: e.clientX,
                y: e.clientY,
                rect: e.currentTarget.getBoundingClientRect(),
              }
          }}
          onPointerCancel={() => {
            press.current = undefined
          }}
          onClick={(e) => {
            const down = press.current
            press.current = undefined
            if (
              !down ||
              !manual ||
              down.shot !== ready ||
              e.button !== 0 ||
              Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8
            )
              return
            const target = e.currentTarget
            const rect = target.getBoundingClientRect()
            // A resize or scroll between press and activation changes the target.
            if (
              rect.left !== down.rect.left ||
              rect.top !== down.rect.top ||
              rect.width !== down.rect.width ||
              rect.height !== down.rect.height
            )
              return
            const x = Math.floor(
              ((e.clientX - rect.left) * target.width) / rect.width
            )
            const y = Math.floor(
              ((e.clientY - rect.top) * target.height) / rect.height
            )
            if (x >= 0 && x < target.width && y >= 0 && y < target.height)
              void control(e, "click", { x, y })
          }}
        />
      </div>
    </section>
  )
}
