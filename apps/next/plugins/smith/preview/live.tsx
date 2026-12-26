import { type Reference, withAbortSignal } from "@earendil-works/pi-roam/v1"
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web"
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import {
  BrowserPane,
  type Event,
  type Live,
  type Scope,
} from "../browser/view/contract.ts"
import { Button } from "../ui/button.tsx"
import {
  AppWindowIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ExternalLinkIcon,
  KeyboardIcon,
  MonitorIcon,
  RotateCwIcon,
} from "../ui/icons.ts"
import { ToolButton } from "../ui/toolbar.tsx"
import { AddressField } from "./address.tsx"
import styles from "./preview.module.css"

type Api = Pick<Reference<typeof BrowserPane>, "next" | "act" | "copy">
type Size = { width: number; height: number }
const views = {
  Fit: "Fit to pane",
  Phone: "Phone · 390 × 844",
  Tablet: "Tablet · 768 × 1024",
  Desktop: "Desktop · 1280 × 800",
}
const sizes = {
  Phone: { width: 390, height: 844 },
  Tablet: { width: 768, height: 1024 },
  Desktop: { width: 1280, height: 800 },
}
const names = new Set(
  "Enter Tab Backspace Delete Escape ArrowUp ArrowDown ArrowLeft ArrowRight Home End PageUp PageDown Insert".split(
    " "
  )
)
/** What a key is called there. Nothing for one that writes a letter. */
function keyOf(event: React.KeyboardEvent) {
  const command = event.ctrlKey || event.metaKey
  if (!names.has(event.key) && (!command || event.key.length !== 1)) return
  return [
    ...(command ? ["ControlOrMeta"] : []),
    ...(event.altKey ? ["Alt"] : []),
    ...(event.shiftKey ? ["Shift"] : []),
    event.key.length === 1 ? event.key.toLowerCase() : event.key,
  ].join("+")
}
const darkNow = () => {
  const { colorScheme } = getComputedStyle(document.documentElement)
  return colorScheme.includes("light")
    ? colorScheme.includes("dark") &&
        matchMedia("(prefers-color-scheme: dark)").matches
    : colorScheme.includes("dark")
}
const encode = (file: File) =>
  new Promise<{ name: string; mime: string; data: string }>(
    (resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        const url = String(reader.result)
        const data = url.slice(url.indexOf(",") + 1)
        resolve({ name: file.name.slice(0, 300), mime: file.type, data })
      }
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(file)
    }
  )
const maxFiles = 20 * 1024 * 1024

type Props = {
  scope: Scope
  /** An address to open first. */
  first: string | undefined
  onFirst: () => void
  onOpen: (address: string) => boolean
  onDraft: () => void
  error: string | undefined
  /** Goes back to the page of a dev server. */
  back: ReactNode
  /** What to show before there is a browser. */
  empty: ReactNode
}
/** The conversation's real Chrome, which the agent uses too. */
export function LiveBrowser(props: Props) {
  const hold = useHeld(BrowserPane, props.scope, [])
  if (hold.kind === "loading") return <div className={styles.empty} />
  if (hold.kind !== "ready")
    return (
      <div className={styles.empty}>
        <p>Only the owner can see the browser of this device.</p>
      </div>
    )
  return <Viewer {...props} api={hold.held.plain} />
}

/** Reads the browser while the pane can be seen. */
function useLive(
  api: Api,
  root: RefObject<HTMLElement | null>,
  canvas: RefObject<HTMLCanvasElement | null>
) {
  const { overlap } = useAction()
  const [state, setState] = useState<Live>()
  const [size, setSize] = useState<Size>()
  const [seen, setSeen] = useState(false)
  const [lost, setLost] = useState(false)
  useEffect(() => {
    let inside = false
    const check = () => setSeen(inside && !document.hidden)
    const observer = new IntersectionObserver((entries) => {
      inside = !!entries.at(-1)?.isIntersecting
      check()
    })
    if (root.current) observer.observe(root.current)
    document.addEventListener("visibilitychange", check)
    return () => {
      observer.disconnect()
      document.removeEventListener("visibilitychange", check)
    }
  }, [])
  useEffect(() => {
    if (!seen) return
    const controller = new AbortController()
    const { signal } = controller
    async function follow() {
      let version: number | undefined, picture: number | undefined
      while (!signal.aborted) {
        const result = await overlap((ctx) =>
          api.next(
            {
              ...(version === undefined ? {} : { version }),
              ...(picture === undefined ? {} : { picture }),
            },
            withAbortSignal(signal, ctx)
          )
        )
        if (signal.aborted) return
        if (result.kind !== "done") {
          setLost(true)
          await new Promise((done) => setTimeout(done, 1500))
          continue
        }
        setLost(false)
        const news = result.value
        if (news.version !== version) setState(news.state)
        version = news.version
        if (!news.state.open) {
          picture = undefined
          setSize(undefined)
        } else if (news.picture) {
          const { jpeg, seq, width, height, across, down } = news.picture
          picture = seq
          const bitmap = await createImageBitmap(
            new Blob([new Uint8Array(jpeg)], { type: "image/jpeg" })
          ).catch(() => undefined)
          const target = canvas.current
          if (bitmap && target && !signal.aborted) {
            const wide = Math.round((bitmap.width * width) / across)
            const high = Math.round((bitmap.height * height) / down)
            if (target.width !== wide) target.width = wide
            if (target.height !== high) target.height = high
            target.getContext("2d")?.drawImage(bitmap, 0, 0)
            setSize((now) =>
              now?.width === width && now.height === height
                ? now
                : { width, height }
            )
          }
          bitmap?.close()
        }
      }
    }
    void follow()
    return () => controller.abort()
  }, [api, seen])
  return { state, size, seen, lost }
}

function Viewer({
  api,
  first,
  onFirst,
  onOpen,
  onDraft,
  error,
  back,
  empty,
}: Props & { api: Api }) {
  const root = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const keys = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const { overlap } = useAction()
  const { state, size, seen, lost } = useLive(api, root, canvas)
  const [failure, setFailure] = useState<string>()
  const [dropping, setDropping] = useState(false)
  const queue = useRef<Event[]>([])
  const sending = useRef(false)

  // One call at a time, in order. What is only a place on the way is dropped.
  async function send(...events: Event[]) {
    const list = queue.current
    for (const event of events) {
      const last = list.at(-1)
      if (event.type === "move" && last?.type === "move") list.pop()
      if (event.type === "wheel" && last?.type === "wheel") {
        list.pop()
        event.dx = (event.dx ?? 0) + (last.dx ?? 0)
        event.dy = (event.dy ?? 0) + (last.dy ?? 0)
      }
      list.push(event)
    }
    if (sending.current) return
    sending.current = true
    while (list.length) {
      const events = list.splice(0, 100)
      const result = await overlap((ctx) => api.act({ events }, ctx))
      setFailure(result.kind === "failed" ? result.error : undefined)
    }
    sending.current = false
  }

  /** The size of the pane, for a page that fits it. */
  function fitted() {
    const { clientWidth = 0, clientHeight = 0 } = stage.current ?? {}
    return {
      width: Math.min(2400, Math.max(320, clientWidth)),
      height: Math.min(2400, Math.max(240, clientHeight)),
    }
  }
  const look = (): Event => ({
    type: "look",
    dark: darkNow(),
    pixels: devicePixelRatio > 1 ? 2 : 1,
  })
  function view(name: keyof typeof views) {
    const { width, height } = name === "Fit" ? fitted() : sizes[name]
    void send({ ...look(), name, width, height })
  }
  const ready = !!state
  useEffect(() => {
    if (!first || !ready || !seen) return
    // An agent's browser keeps its size: it may be looking at the layout.
    void send(state.open ? look() : { ...look(), name: "Fit", ...fitted() }, {
      type: "navigate",
      url: first,
    })
    onFirst()
  }, [first, ready, seen])
  const open = !!state?.open && !state.shared
  useEffect(() => {
    if (open && seen) void send(look())
  }, [open, seen])
  const fits = open && seen && state.view?.name === "Fit"
  useEffect(() => {
    if (!fits || !stage.current) return
    let timer: ReturnType<typeof setTimeout>
    let before = ""
    const observer = new ResizeObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        const now = fitted()
        // Another device of this person may have it at its own size.
        if (`${now.width} ${now.height}` === before) return
        before = `${now.width} ${now.height}`
        view("Fit")
      }, 200)
    })
    observer.observe(stage.current)
    return () => {
      clearTimeout(timer)
      observer.disconnect()
    }
  }, [fits])

  const tab = state?.tabs.find(({ id }) => id === state.active)
  function place(event: { clientX: number; clientY: number }) {
    const rect = canvas.current?.getBoundingClientRect()
    if (!rect?.width || !size) return
    return {
      x: ((event.clientX - rect.left) / rect.width) * size.width,
      y: ((event.clientY - rect.top) / rect.height) * size.height,
      scale: size.width / rect.width,
    }
  }
  const touch = useRef<{ x: number; y: number; moved: boolean }>(undefined)
  const button = (event: React.PointerEvent) =>
    event.button === 2 ? "right" : event.button === 1 ? "middle" : "left"
  // `detail` is 0 for pointer events, so clicks in a row are counted here.
  const clicks = useRef({ at: 0, x: 0, y: 0, count: 0 })
  function press(event: React.PointerEvent) {
    const at = place(event)
    if (!at) return
    event.preventDefault()
    const { x, y } = at
    if (event.pointerType === "touch") {
      touch.current = { x: event.clientX, y: event.clientY, moved: false }
      return
    }
    keys.current?.focus({ preventScroll: true })
    event.currentTarget.setPointerCapture(event.pointerId)
    const last = clicks.current
    const again =
      event.timeStamp - last.at < 450 && Math.hypot(x - last.x, y - last.y) < 6
    const count = again ? (last.count % 3) + 1 : 1
    clicks.current = { at: event.timeStamp, x, y, count }
    void send({ type: "down", x, y, button: button(event), count })
  }
  function move(event: React.PointerEvent) {
    const at = place(event)
    if (!at) return
    const { x, y, scale } = at
    const from = touch.current
    if (event.pointerType !== "touch") return void send({ type: "move", x, y })
    if (!from) return
    const dx = from.x - event.clientX,
      dy = from.y - event.clientY
    if (!from.moved && Math.hypot(dx, dy) < 8) return
    touch.current = { x: event.clientX, y: event.clientY, moved: true }
    void send({ type: "wheel", x, y, dx: dx * scale, dy: dy * scale })
  }
  function release(event: React.PointerEvent) {
    const at = place(event)
    if (!at) return
    const { x, y } = at
    if (event.pointerType === "touch") {
      const from = touch.current
      touch.current = undefined
      if (from && !from.moved)
        void send({ type: "down", x, y }, { type: "up", x, y })
      return
    }
    const { count } = clicks.current
    void send({ type: "up", x, y, button: button(event), count })
  }
  // Not React's: that one may not keep the pane from scrolling.
  const scroll = useRef<(event: WheelEvent) => void>(undefined)
  useLayoutEffect(() => {
    scroll.current = (event) => {
      const at = place(event)
      if (!at) return
      event.preventDefault()
      const { x, y, scale } = at
      const line = event.deltaMode === 1 ? 16 : scale
      void send({
        type: "wheel",
        x,
        y,
        dx: event.deltaX * line,
        dy: event.deltaY * line,
      })
    }
  })
  useEffect(() => {
    const target = canvas.current
    const listen = (event: WheelEvent) => scroll.current?.(event)
    target?.addEventListener("wheel", listen, { passive: false })
    return () => target?.removeEventListener("wheel", listen)
  }, [])
  // A hidden text field takes the keys, so phones show their keyboard and
  // input methods work.
  const write = useRef<(event: Event) => void>(undefined)
  useLayoutEffect(() => {
    write.current = (event) => void send(event)
  })
  useEffect(() => {
    const field = keys.current
    if (!field) return
    const before = (event: InputEvent) => {
      if (event.isComposing) return
      event.preventDefault()
      const { inputType: type, data } = event
      if (type.startsWith("insertLine") || type === "insertParagraph")
        write.current?.({ type: "key", key: "Enter" })
      else if (type.startsWith("insert") && data)
        write.current?.({ type: "text", text: data })
      else if (type === "deleteContentBackward")
        write.current?.({ type: "key", key: "Backspace" })
      else if (type === "deleteContentForward")
        write.current?.({ type: "key", key: "Delete" })
    }
    const composed = (event: CompositionEvent) => {
      if (event.data) write.current?.({ type: "text", text: event.data })
      field.value = ""
    }
    field.addEventListener("beforeinput", before)
    field.addEventListener("compositionend", composed)
    return () => {
      field.removeEventListener("beforeinput", before)
      field.removeEventListener("compositionend", composed)
    }
  }, [])
  function copy(cut: boolean) {
    const text = overlap((ctx) => api.copy({ cut }, ctx)).then((result) =>
      result.kind === "done" ? result.value : ""
    )
    // Safari takes it only within the key press, so it gets the promise.
    const blob = text.then((it) => new Blob([it], { type: "text/plain" }))
    void navigator.clipboard
      ?.write([new ClipboardItem({ "text/plain": blob })])
      .catch(() => {})
  }
  async function give(files: FileList | null, at?: { x: number; y: number }) {
    const list = [...(files ?? [])]
    if (!list.length) return
    if (list.reduce((sum, { size }) => sum + size, 0) > maxFiles)
      return setFailure("Files can be up to 20 MB together.")
    void send({
      type: "files",
      files: await Promise.all(list.map(encode)),
      ...at,
    })
  }

  const message = error ?? failure ?? state?.problem
  return (
    <div
      data-smith-ui=""
      ref={root}
      className={styles.browser}
      data-smith-live=""
    >
      <div className={styles.toolbar}>
        {back}
        <ToolButton
          label="Back"
          disabled={!open || !tab}
          onClick={() => void send({ type: "back" })}
        >
          <ArrowLeftIcon />
        </ToolButton>
        <ToolButton
          label="Forward"
          disabled={!open || !tab}
          onClick={() => void send({ type: "forward" })}
        >
          <ArrowRightIcon />
        </ToolButton>
        <ToolButton
          label="Reload"
          disabled={!open || !tab}
          onClick={() => void send({ type: "reload" })}
        >
          <RotateCwIcon />
        </ToolButton>
        <AddressField
          value={first ?? (tab?.url === "about:blank" ? "" : (tab?.url ?? ""))}
          invalid={!!error}
          onOpen={onOpen}
          onDraft={onDraft}
        />
        {open && (
          <span className={styles.touch}>
            <ToolButton
              label="Show the keyboard"
              onClick={() => keys.current?.focus()}
            >
              <KeyboardIcon />
            </ToolButton>
          </span>
        )}
        {open && state.tabs.length > 1 && (
          <label title={`${state.tabs.length} tabs`} className={styles.tabs}>
            <AppWindowIcon />
            {state.tabs.length}
            <select
              aria-label="Tabs"
              value={state.active ?? ""}
              onChange={(event) => {
                const { value } = event.target
                void send(
                  value === "close"
                    ? { type: "close", id: state.active }
                    : { type: "switch", id: value }
                )
              }}
            >
              {state.tabs.map(({ id, title, url }) => (
                <option key={id} value={id}>
                  {title || url}
                </option>
              ))}
              <option value="close">Close this tab</option>
            </select>
          </label>
        )}
        {open && (
          <label title={`Viewport: ${state.view?.name ?? "Desktop"}`}>
            <MonitorIcon />
            <select
              aria-label="Viewport"
              value={state.view?.name ?? "Desktop"}
              onChange={(event) =>
                view(event.target.value as keyof typeof views)
              }
            >
              {Object.entries(views).map(([name, label]) => (
                <option key={name} value={name}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        {open && (
          <a
            aria-label="Open in a new tab"
            aria-disabled={!tab}
            title="Open in a new tab"
            href={/^https?:/.test(tab?.url ?? "") ? tab?.url : undefined}
            target="_blank"
            rel="noopener noreferrer"
          >
            <ExternalLinkIcon />
          </a>
        )}
      </div>
      {message && (
        <div role="alert" className={styles.error}>
          {message}
        </div>
      )}
      {open && state.files && (
        <div className={styles.notice}>
          The page asks for {state.files.multiple ? "files" : "a file"}.
          <div>
            <Button
              variant="outline"
              size="xs"
              onClick={() => void send({ type: "files", files: [] })}
            >
              Cancel
            </Button>
            <Button size="xs" onClick={() => picker.current?.click()}>
              Choose…
            </Button>
          </div>
          <input
            ref={picker}
            type="file"
            hidden
            multiple={state.files.multiple}
            onChange={(event) => {
              void give(event.currentTarget.files)
              event.currentTarget.value = ""
            }}
          />
        </div>
      )}
      <div
        ref={stage}
        className={styles.screen}
        data-dropping={dropping || undefined}
        onDragOver={(event) => {
          if (!open || !event.dataTransfer.types.includes("Files")) return
          event.preventDefault()
          event.stopPropagation()
          event.dataTransfer.dropEffect = "copy"
          setDropping(true)
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={(event) => {
          setDropping(false)
          const at = place(event)
          if (!open || !at || !event.dataTransfer.files.length) return
          event.preventDefault()
          event.stopPropagation()
          void give(event.dataTransfer.files, { x: at.x, y: at.y })
        }}
      >
        <textarea
          ref={keys}
          aria-label="Keys for the browser"
          className={styles.keys}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            const key = event.key.toLowerCase()
            const command = event.metaKey || event.ctrlKey
            // Comes as text: Chrome there cannot read this clipboard.
            if (command && key === "v") return
            if (command && (key === "c" || key === "x")) {
              event.preventDefault()
              event.stopPropagation()
              return copy(key === "x")
            }
            const name = keyOf(event)
            if (!name) return
            event.preventDefault()
            event.stopPropagation()
            if (name === "ControlOrMeta+l") {
              const field = root.current?.querySelector("input[name=address]")
              return (field as HTMLElement | null)?.focus()
            }
            void send(
              name === "ControlOrMeta+r"
                ? { type: "reload" }
                : { type: "key", key: name }
            )
          }}
          onPaste={(event) => {
            event.preventDefault()
            const text = event.clipboardData.getData("text/plain")
            if (text) void send({ type: "text", text })
          }}
        />
        <canvas
          ref={canvas}
          role="img"
          aria-label={tab?.title || "Browser"}
          hidden={!open || !size}
          style={{
            maxWidth: `min(100%, ${size?.width ?? 0}px)`,
            maxHeight: `min(100%, ${size?.height ?? 0}px)`,
            cursor: state?.cursor,
          }}
          onPointerDown={press}
          onPointerMove={move}
          onPointerUp={release}
          onPointerCancel={() => {
            touch.current = undefined
          }}
          onContextMenu={(event) => event.preventDefault()}
        />
        {open && (state.loading || !size) && (
          <span
            role="status"
            aria-label="Loading the page"
            className={styles.loading}
          />
        )}
        {state?.shared ? (
          <div className={styles.empty}>
            <p>
              The agent uses a tab of your own Chrome:{" "}
              <strong>{tab?.title || tab?.url}</strong>. Watch it there.
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void send({ type: "end" })}
            >
              Take the tab back
            </Button>
          </div>
        ) : (
          state && !open && <div className={styles.empty}>{empty}</div>
        )}
        {(lost || !state) && (
          <div role="status" className={styles.lost}>
            {lost ? "Connecting to the browser again…" : ""}
          </div>
        )}
      </div>
    </div>
  )
}
