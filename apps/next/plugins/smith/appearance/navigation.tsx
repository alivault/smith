import { type FacetSelf } from "@earendil-works/pi-roam/v1"
import {
  type Command,
  command,
  createPortal,
  useCommand,
  useCommandKeys,
} from "@earendil-works/pi-roam/v1/web"
import {
  type ComponentProps,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { smith } from "../plugin.ts"
import { Button } from "../ui/button.tsx"
import {
  ArrowDownIcon,
  ArrowDownToLineIcon,
  ArrowUpIcon,
  ArrowUpToLineIcon,
  LoaderCircleIcon,
} from "../ui/icons.ts"
import { TitleTooltip, TooltipProvider } from "../ui/tooltip.tsx"
import { neighbors } from "./jumps.ts"
import { hasEarlier, seek, toTop } from "./seek.ts"

const labels = smith.messages(
  {
    en: {
      previous: "Jump to your previous message",
      next: "Jump to your next message",
      latest: "Jump to latest message",
      first: "Jump to first message",
    },
  },
  "jumps"
)
type Jump = "first" | "previous" | "next" | "latest"
// Smith's keys. First has none there either.
const keys = { previous: "alt+left", next: "alt+right", latest: "alt+down" }
const jump = (id: Jump, icon: Command["icon"]): Command => ({
  id: smith.id(`jump-${id}`),
  title: labels.message(id),
  icon,
  ...(id === "first" ? {} : { keys: [keys[id]] }),
})
const first = jump("first", ArrowUpIcon)
const previous = jump("previous", ArrowUpToLineIcon)
const next = jump("next", ArrowDownToLineIcon)
const latest = jump("latest", ArrowDownIcon)
export function registerJumps(self: FacetSelf) {
  for (const each of [first, previous, next, latest]) command(self, each)
  return labels.translations
}

const own = '[data-transcript-user="own"]'
const working = "[data-transcript-working]"
const edge = "[data-transcript-edge]"
const watched = `${own}, ${working}, ${edge}`
/** Where a message stands after a jump, below the fade at the top. */
const inset = 24

/** The jumps of a transcript that is on the page, for the keys. */
const runs = new Map<HTMLElement, (jump: Jump) => void>()

/** The transcript beside what has the focus, else the first one in view. */
function current() {
  const shown = [...runs.keys()].filter(
    (viewport) => viewport.isConnected && viewport.getClientRects().length
  )
  for (let at = document.activeElement; at; at = at.parentElement) {
    const found = shown.find((viewport) => at.contains(viewport))
    if (found) return runs.get(found)
  }
  return shown[0] && runs.get(shown[0])
}

/**
 * What the focus leaves to the jumps. Alt with an arrow moves the caret by
 * word, so a field keeps it. Only an empty composer gives it away, and one
 * with text still gives Alt+Down.
 */
function freeKeys() {
  const at = document.activeElement
  if (!(at instanceof HTMLElement)) return 2
  const field = at.closest<HTMLElement>(
    'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"]'
  )
  if (!field) return 2
  if (!field.closest("[data-message]")) return 0
  const text =
    field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement
      ? field.value
      : field.textContent
  return text ? 1 : 2
}

/** The keys, once for the page. */
export function JumpKeys() {
  const [free, setFree] = useState(2)
  useEffect(() => {
    const read = () => setFree(freeKeys())
    // After the focus has moved, or the field was cleared by a send.
    const later = () => queueMicrotask(read)
    const events = ["focusin", "focusout", "input", "keyup"]
    for (const type of events) document.addEventListener(type, later, true)
    read()
    return () => {
      for (const type of events) document.removeEventListener(type, later, true)
    }
  }, [])
  const go = (jump: Jump) => () => current()?.(jump)
  useCommand(first, go("first"))
  useCommand(previous, free === 2 ? go("previous") : undefined)
  useCommand(next, free === 2 ? go("next") : undefined)
  useCommand(latest, free ? go("latest") : undefined)
  return null
}

// Keep the runtime's own scroller, keyboard, follow-end logic and history
// loading. Its latest button stays mounted, hidden, and does what ours asks.
export function Navigation({ end }: { end: Element }) {
  const host = end.parentElement
  const scroller = host?.parentElement?.querySelector<HTMLElement>(
    ":scope > [data-transcript-scroller]"
  )
  if (!host || !scroller) return null
  return createPortal(<Jumps viewport={scroller} end={end} />, host)
}

function targets(viewport: HTMLElement, rows: Element[]) {
  const range = viewport.scrollHeight - viewport.clientHeight
  if (!viewport.clientHeight || range < 2) return { offset: 0 }
  const y = viewport.getBoundingClientRect().top + inset
  const at = (i: number) => rows[i]!.getBoundingClientRect().top - y
  const found = neighbors(rows.length, at)
  const { previous } = found
  const reversed = viewport.hasAttribute("data-reversed")
  const offset = viewport.scrollTop + (reversed ? range : 0)
  // At the very start the first message is the one being read already.
  const reading =
    offset <= 1 && rows.length > 0 && at(0) < viewport.clientHeight / 2
  const next = reading ? (rows.length > 1 ? at(1) : undefined) : found.next
  return {
    offset,
    previous: offset > 1 ? previous : undefined,
    next: range - offset > 1 ? next : undefined,
  }
}
const messages = (viewport: HTMLElement) =>
  Array.from(viewport.querySelectorAll(own))
/** Their rows: to measure in a row out of view, the browser lays it out. */
const rowsOf = (viewport: HTMLElement) =>
  messages(viewport).map((each) => each.closest("[data-row-key]") ?? each)

type Shown = Record<Jump | "streaming", boolean>
const nothing: Shown = {
  first: false,
  previous: false,
  next: false,
  latest: false,
  streaming: false,
}

function Jumps({ viewport, end }: { viewport: HTMLElement; end: Element }) {
  const [shown, show] = useState(nothing)
  const [loading, setLoading] = useState<Jump>()
  const seeking = useRef<AbortController>(undefined)
  const column = useRef<HTMLDivElement>(null)
  // On a phone they stand over the text, so they leave once the scrolling has
  // stopped (appearance.css). Text that streams in also scrolls: only a finger
  // brings them back, and what still moves away from the end keeps them.
  const wake = useRef<() => void>(undefined)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const stay = () => {
      clearTimeout(timer)
      delete column.current?.dataset.resting
      timer = setTimeout(() => {
        if (column.current) column.current.dataset.resting = ""
      }, 2000)
    }
    const scrolled = () => {
      if (
        column.current?.dataset.resting === undefined &&
        end.hasAttribute("data-shown")
      )
        stay()
    }
    wake.current = stay
    stay()
    const passive = { passive: true }
    viewport.addEventListener("touchmove", stay, passive)
    viewport.addEventListener("wheel", stay, passive)
    viewport.addEventListener("scroll", scrolled, passive)
    return () => {
      clearTimeout(timer)
      viewport.removeEventListener("touchmove", stay)
      viewport.removeEventListener("wheel", stay)
      viewport.removeEventListener("scroll", scrolled)
    }
  }, [viewport, end])
  useLayoutEffect(() => {
    let raf = 0,
      dirty = true,
      rows: Element[] = []
    const measure = () => {
      raf = 0
      if (dirty) {
        rows = rowsOf(viewport)
        dirty = false
      }
      const { offset, previous, next } = targets(viewport, rows)
      const earlier = hasEarlier(viewport)
      const now: Shown = {
        first: offset > 1 || earlier,
        previous: previous !== undefined || earlier,
        next: next !== undefined,
        latest: end.hasAttribute("data-shown"),
        streaming: viewport.querySelector(working) !== null,
      }
      show((was) =>
        (Object.keys(now) as (keyof Shown)[]).every((k) => was[k] === now[k])
          ? was
          : now
      )
    }
    const update = () => {
      if (!raf) raf = requestAnimationFrame(measure)
    }
    const observer = new ResizeObserver(update)
    observer.observe(viewport)
    if (viewport.firstElementChild) observer.observe(viewport.firstElementChild)
    const content = new MutationObserver((records) => {
      if (
        records.some(
          (r) =>
            r.target === viewport.firstElementChild ||
            r.type === "attributes" ||
            [...r.addedNodes, ...r.removedNodes].some(
              (n) =>
                n instanceof Element &&
                (n.matches(watched) || n.querySelector(watched))
            )
        )
      ) {
        dirty = true
        update()
      }
    })
    content.observe(viewport, {
      subtree: true,
      childList: true,
      attributeFilter: ["data-transcript-user", "data-transcript-edge"],
    })
    const latest = new MutationObserver(update)
    latest.observe(end, { attributeFilter: ["data-shown"] })
    viewport.addEventListener("scroll", update, { passive: true })
    update()
    return () => {
      observer.disconnect()
      content.disconnect()
      latest.disconnect()
      viewport.removeEventListener("scroll", update)
      cancelAnimationFrame(raf)
    }
  }, [viewport, end])

  async function look(jump: Jump, found: () => boolean) {
    const control = new AbortController()
    seeking.current = control
    setLoading(jump)
    const done = await seek(viewport, found, control.signal)
    if (seeking.current === control) {
      seeking.current = undefined
      setLoading(undefined)
    }
    return done
  }
  async function run(jump: Jump) {
    seeking.current?.abort()
    if (jump === "latest") {
      end.querySelector("button")?.click()
      return
    }
    const rows = messages(viewport)
    const to = targets(viewport, rows)
    if (jump === "first") {
      if (!hasEarlier(viewport) || (await look(jump, () => false)))
        toTop(viewport)
      return
    }
    const top = to[jump]
    if (top !== undefined) {
      viewport.scrollBy({ top, behavior: "instant" })
      return
    }
    if (jump === "next" || !hasEarlier(viewport)) return
    // Not drawn yet. It is the last of yours above the ones that are.
    const known = new Set(rows)
    const before = () =>
      messages(viewport)
        .filter((row) => !known.has(row))
        .at(-1)
    if (!(await look(jump, () => before() !== undefined))) return
    const row = before()
    if (row)
      viewport.scrollBy({
        top:
          row.getBoundingClientRect().top -
          viewport.getBoundingClientRect().top -
          inset,
        behavior: "instant",
      })
    else toTop(viewport)
  }
  const latestRun = useRef(run)
  useLayoutEffect(() => {
    latestRun.current = run
  })
  useEffect(() => {
    runs.set(viewport, (jump) => void latestRun.current(jump))
    // Who sends wants to see it (lib/phone-patch.mjs).
    const sent = ({ detail }: CustomEventInit<string>) => {
      const own = viewport.closest<HTMLElement>("[data-smith-conversation]")
      if (own?.dataset.smithConversation === detail)
        void latestRun.current("latest")
    }
    document.addEventListener("smith:sent", sent as EventListener)
    return () => {
      document.removeEventListener("smith:sent", sent as EventListener)
      runs.delete(viewport)
      seeking.current?.abort()
    }
  }, [viewport])

  const button = (
    jump: Jump,
    Icon: typeof ArrowUpIcon,
    title: string,
    kbd?: string | null
  ) => (
    <JumpButton
      jump={jump}
      title={title}
      kbd={kbd}
      disabled={!shown[jump]}
      busy={loading === jump || (jump === "latest" && shown.streaming)}
      label={
        loading === jump
          ? `${title}, loading`
          : jump === "latest" && shown.streaming
            ? `${title}, response is streaming`
            : title
      }
      onClick={() => {
        // The arrow keys scroll the list after it. Without this, a button
        // that hides under the focus would lose it to the page.
        viewport.focus({ preventScroll: true })
        wake.current?.()
        void run(jump)
      }}
    >
      <Icon className="size-4" />
    </JumpButton>
  )
  return (
    <TooltipProvider>
      <div ref={column} data-smith-jumps="" data-smith-ui="">
        {button("first", ArrowUpIcon, "Jump to first message")}
        {button(
          "previous",
          ArrowUpToLineIcon,
          "Jump to your previous message",
          useCommandKeys(previous)
        )}
        {button(
          "next",
          ArrowDownToLineIcon,
          "Jump to your next message",
          useCommandKeys(next)
        )}
        {button(
          "latest",
          ArrowDownIcon,
          "Jump to latest message",
          useCommandKeys(latest)
        )}
      </div>
    </TooltipProvider>
  )
}

function JumpButton({
  jump,
  title,
  kbd,
  label,
  busy,
  children,
  ...props
}: Pick<ComponentProps<typeof Button>, "disabled" | "onClick" | "children"> & {
  jump: Jump
  title: string
  kbd?: string | null | undefined
  label: string
  busy: boolean
}) {
  return (
    <TitleTooltip title={title} kbd={kbd} side="left">
      <Button
        variant="outline"
        size="icon"
        type="button"
        className="pointer-events-auto relative rounded-full bg-secondary text-secondary-foreground hover:bg-accent disabled:pointer-events-none disabled:opacity-0 dark:bg-secondary dark:hover:bg-accent"
        data-smith-jump={jump}
        aria-label={label}
        aria-busy={busy || undefined}
        // The focus stays, and so a phone's keyboard. Not at the pointer's
        // press: WebKit then makes no click of a tap.
        onMouseDown={(event) => event.preventDefault()}
        {...props}
      >
        {children}
        {busy && !props.disabled && (
          <LoaderCircleIcon
            aria-hidden="true"
            strokeWidth={1.5}
            className="absolute -inset-px size-[calc(100%+2px)] text-primary motion-safe:animate-spin"
          />
        )}
      </Button>
    </TitleTooltip>
  )
}
