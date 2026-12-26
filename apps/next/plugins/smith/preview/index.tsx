import { tunnelWords } from "./words.ts"
import { ToolButton } from "../ui/toolbar.tsx"
import { Button } from "../ui/button.tsx"
import { Input } from "../ui/input.tsx"
import {
  BotIcon,
  GlobeIcon,
  ExternalLinkIcon,
  HistoryIcon,
  MonitorIcon,
  RotateCwIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
} from "../ui/icons.ts"
import { type FacetSelf } from "@earendil-works/pi-roam/v1"
import { useForwards } from "./use-forwards.ts"
import {
  forwardUrl,
  localSmith,
  planPreview,
  type Source,
  type Plan,
} from "./forwarding.ts"
import {
  command,
  plugin,
  PublicIcon,
  useCommand,
  useAction,
  usePageSlot,
} from "@earendil-works/pi-roam/v1/web"

import {
  sidePart,
  type SideCommandsProps,
  type SidePartProps,
} from "@earendil-works/pi-roam/v1/web/transcript"
import { useLayoutEffect, useRef, useState } from "react"
import { smith } from "../plugin.ts"
import { LiveBrowser } from "./live.tsx"
import { empty, isLocal, siteUrl, visit, type Visits } from "./navigation.ts"
import styles from "./preview.module.css"

const web = plugin("alivault.smith")
const labels = smith.messages(
  { en: { browser: "Browser", open: "Open browser preview" } },
  "preview"
)
export const PreviewPane = web.sidePart<undefined>("preview")
const openPreview = {
  id: smith.id("open-preview"),
  title: labels.message("open"),
  icon: PublicIcon,
}
// URLs may contain private parameters. Keep them out of disk storage and session links.
const visits = web.pageSlot<Visits>("preview-history", { initial: empty })

// Which of the two the pane shows. Nothing: the one that has a page.
const kinds = web.pageSlot<"live" | "page" | undefined>("browser-kind", {
  initial: undefined,
})

function Commands({ open }: SideCommandsProps<undefined>) {
  useCommand(openPreview, () => open())
  return null
}

export function registerPreview(self: FacetSelf) {
  command(self, openPreview)
  return {
    translations: [...labels.translations, ...tunnelWords.translations],
    part: sidePart({
      token: PreviewPane,
      title: labels.message("browser"),
      icon: PublicIcon,
      component: Browser,
      commands: Commands,
      keepMounted: true,
    }),
  }
}

const sizes = {
  Fit: null,
  Phone: [390, 844],
  Tablet: [768, 1024],
  Desktop: [1440, 900],
} as const
type Viewport = keyof typeof sizes

function Frame({ url, viewport }: { url: string; viewport: Viewport }) {
  const stage = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  const [loading, setLoading] = useState(true)
  const size = sizes[viewport]
  useLayoutEffect(() => {
    if (!stage.current || !size) return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setScale(Math.min(1, width / size[0], height / size[1]))
    })
    observer.observe(stage.current)
    return () => observer.disconnect()
  }, [size])
  return (
    <div
      className={styles.stage}
      ref={stage}
      data-fixed={size ? "" : undefined}
    >
      <iframe
        title="Browser preview"
        src={url}
        referrerPolicy="no-referrer"
        sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads"
        onLoad={() => setLoading(false)}
        style={
          size
            ? { width: size[0], height: size[1], transform: `scale(${scale})` }
            : undefined
        }
      />
      {loading && (
        <span
          role="status"
          aria-label="Loading the page"
          className={styles.loading}
        />
      )}
    </div>
  )
}

function Browser(props: SidePartProps<undefined>) {
  const ports = useForwards(props)
  if (ports.loading)
    return <div className={styles.empty}>Checking session machine…</div>
  const scope = JSON.stringify([
    props.session,
    props.conversation,
    ports.machine,
    ports.initial,
  ])
  return (
    <Preview
      key={scope}
      scope={scope}
      ports={ports}
      session={props.session}
      conversation={props.conversation}
    />
  )
}

function Preview({
  ports,
  scope,
  session,
  conversation,
}: {
  ports: ReturnType<typeof useForwards>
  scope: string
} & Pick<SidePartProps<undefined>, "session" | "conversation">) {
  const { machine, name, manage, settings, unavailable, rows } = ports
  const [source, setSource] = useState<Source>(ports.initial)
  const [history, setHistory] = usePageSlot(visits, `${scope}:${source}`)
  const { urls, index } = history
  const requested = urls[index]
  const [draft, setDraft] = useState<string>()
  const [error, setError] = useState<string>()
  const [confirm, setConfirm] = useState<Extract<Plan, { kind: "confirm" }>>()
  const [reload, setReload] = useState(0)
  const [viewport, setViewport] = useState<Viewport>("Fit")
  const [kind, setKind] = usePageSlot(kinds, scope)
  const [first, setFirst] = useState<string>()
  const field = useRef<HTMLInputElement>(null)
  const action = useAction(manage)
  const origin = window.location.origin
  const forwards = rows.flatMap((row) => {
    const url = forwardUrl(row, origin)
    if (!url) return []
    const label = `${row.name ? `${row.name} · ` : ""}${row.port}${row.public ? " · Public" : ""}`
    return [{ row, url, label }]
  })
  const exists = confirm && rows.some((row) => row.port === confirm.port)
  const active = forwards.find(({ url }) => requested?.startsWith(url))
  // A dead tunnel may have been replaced by a different local service.
  const current =
    source === "machine" &&
    ports.ssh &&
    requested?.startsWith("http:") &&
    !active
      ? undefined
      : requested

  const live = ports.live && machine && kind !== "page" && (kind || !current)

  function clear() {
    setConfirm(undefined)
    setError(undefined)
  }
  function show(next: Visits) {
    setHistory(next)
    setDraft(undefined)
    clear()
    setReload((n) => n + 1)
  }
  function open(value: string): boolean {
    if (action.pending) return false
    clear()
    // Most sites refuse to be shown inside another page, so they open in a
    // real browser. So does a port when this is another computer or a phone.
    const site = ports.live && siteUrl(value)
    if (
      site &&
      !forwards.some(({ url }) => site.startsWith(url)) &&
      (!isLocal(site) || (source === "browser" && !localSmith(origin)))
    ) {
      setDraft(undefined)
      setFirst(site)
      setKind("live")
      return true
    }
    const plan = planPreview(value, origin, source, rows, unavailable)
    if (
      ports.ssh &&
      source === "machine" &&
      /^https:\/\/(localhost|127\.0\.0\.1|\[::1\])[:/]/i.test(value.trim())
    ) {
      setError("Use an HTTP localhost address for an SSH preview.")
      return false
    }
    if (plan.kind === "error") {
      if (plan.reason !== unavailable) setError(plan.reason)
      field.current?.focus()
      return false
    }
    setKind("page")
    if (plan.kind === "visit") show(visit(history, plan.url))
    else {
      setDraft(value)
      setConfirm(plan)
    }
    field.current?.blur()
    return true
  }
  async function create() {
    if (
      !confirm ||
      !machine ||
      unavailable ||
      action.pending ||
      source !== "machine"
    )
      return
    const { port, destination } = confirm
    if (exists) return void open(destination.href)
    if (!manage) return
    // A new native forward defaults to private. Omitting name and public also
    // preserves both if another client just created one on this port.
    const result = await action.run((ctx) =>
      manage.open({ machine, port }, ctx)
    )
    if (result.kind === "busy") return
    clear()
    if (result.kind === "failed") return setError(result.error)
    const url = forwardUrl(result.value, origin, destination)
    if (result.value.public)
      return setError(
        "This port is already public. Review its access in Port forwards before opening it."
      )
    if (!url)
      return setError(
        "Forward created. Try again when its private address is ready."
      )
    show(visit(history, url))
  }
  async function close() {
    if (!active || !machine || !manage || action.pending) return
    const { forward, port } = active.row
    if (
      !window.confirm(
        `Close the forward for ${name} port ${port}? This disconnects everyone using it.`
      )
    )
      return
    const result = await action.run((ctx) =>
      manage.close({ machine, forward }, ctx)
    )
    if (result.kind === "failed") setError(result.error)
    if (result.kind === "done") {
      const kept = urls.filter((url) => !url.startsWith(active.url))
      show({ urls: kept, index: kept.length })
    }
  }

  const hint = (
    <>
      <GlobeIcon />
      <p>
        Enter a port like{" "}
        <Button
          variant="outline"
          size="xs"
          type="button"
          disabled={action.pending}
          onClick={() => open("5173")}
        >
          5173
        </Button>{" "}
        or the address of a site.
      </p>
    </>
  )
  if (live)
    return (
      <LiveBrowser
        scope={{ session, conversation, machine }}
        first={first}
        onFirst={() => setFirst(undefined)}
        onOpen={open}
        onDraft={clear}
        error={error}
        back={
          (current || confirm) && (
            <ToolButton
              label="Show the dev server"
              onClick={() => setKind("page")}
            >
              <GlobeIcon />
            </ToolButton>
          )
        }
        empty={hint}
      />
    )
  return (
    <div data-smith-ui="" className={styles.browser} data-smith-preview="">
      <fieldset className={styles.toolbar} disabled={action.pending}>
        {ports.live && (
          <ToolButton
            label="Show the agent’s browser"
            onClick={() => setKind("live")}
          >
            <BotIcon />
          </ToolButton>
        )}
        <ToolButton
          label="Back"
          disabled={index <= 0}
          onClick={() => show({ urls, index: index - 1 })}
        >
          <ArrowLeftIcon />
        </ToolButton>
        <ToolButton
          label="Forward"
          disabled={index + 1 >= urls.length}
          onClick={() => show({ urls, index: index + 1 })}
        >
          <ArrowRightIcon />
        </ToolButton>
        <ToolButton
          label="Reload"
          disabled={!current}
          onClick={() => show(history)}
        >
          <RotateCwIcon />
        </ToolButton>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            open(draft ?? current ?? "")
          }}
        >
          <Input
            className="h-8 truncate border-transparent bg-muted/60 text-sm pointer-coarse:h-9 pointer-coarse:text-base"
            ref={field}
            aria-label="Dev server address"
            aria-invalid={!!error}
            name="address"
            inputMode="url"
            placeholder="Port or URL"
            value={draft ?? current ?? ""}
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="none"
            autoComplete="off"
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => {
              setDraft(event.target.value)
              clear()
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation()
                setDraft(undefined)
                clear()
                event.currentTarget.blur()
              }
            }}
          />
        </form>
        {(urls.length > 1 ||
          (!current && urls.length > 0) ||
          forwards.length > 0) && (
          <label title="History and dev servers">
            <HistoryIcon />
            <select
              aria-label="History and dev servers"
              value=""
              onChange={(event) => {
                const value = event.target.value
                if (value.startsWith("port:")) open(value.slice(5))
                else show({ urls, index: Number(value) })
              }}
            >
              <option value="" disabled>
                History and dev servers
              </option>
              {forwards.length > 0 && (
                <optgroup label="Forwarded ports">
                  {forwards.map(({ label, url }) => (
                    <option key={url} value={`port:${url}`}>
                      {label}
                    </option>
                  ))}
                </optgroup>
              )}
              {urls
                .map((url, i) => (
                  <option key={i} value={i}>
                    {i === index ? "✓ " : ""}
                    {url}
                  </option>
                ))
                .reverse()}
            </select>
          </label>
        )}
        <label title={`Viewport: ${viewport}`}>
          <MonitorIcon />
          <select
            aria-label="Viewport"
            value={viewport}
            onChange={(event) => setViewport(event.target.value as Viewport)}
          >
            {Object.entries(sizes).map(([name, size]) => (
              <option key={name} value={name}>
                {size ? `${name} · ${size.join(" × ")}` : "Fit to pane"}
              </option>
            ))}
          </select>
        </label>
        <a
          aria-label="Open in a new tab"
          aria-disabled={!current}
          title="Open in a new tab"
          href={action.pending ? undefined : current}
          target="_blank"
          rel="noopener noreferrer"
        >
          <ExternalLinkIcon />
        </a>
      </fieldset>
      {(machine || ports.initial === "machine") && (
        <div className={styles.source}>
          <label>
            Load ports from{" "}
            <select
              value={source}
              disabled={action.pending}
              onChange={(e) => {
                setSource(e.target.value as Source)
                clear()
              }}
            >
              <option value="browser">This browser</option>
              <option value="machine">{name} · forwarded</option>
            </select>
          </label>
          {active && (
            <span title={name}>
              {name}:{active.row.port} ·{" "}
              {ports.ssh
                ? "Localhost"
                : active.row.public
                  ? "Public"
                  : "Private"}
            </span>
          )}
          {active && manage && (
            <Button
              variant="outline"
              size="xs"
              type="button"
              disabled={action.pending}
              onClick={() => void close()}
            >
              Close forward
            </Button>
          )}
          {settings && <a href={settings}>Port forwards</a>}
        </div>
      )}
      {source === "machine" && unavailable && (
        <div role="status" className={styles.notice}>
          {unavailable} Choose “This browser” for a local port. If you have SSH
          access, run <code>smith-next forward HOST --ports 5173</code> in your
          local terminal with your trusted hostname and dev port.
        </div>
      )}
      {error && (source !== "machine" || error !== unavailable) && (
        <div role="alert" className={styles.error}>
          {error}
        </div>
      )}
      {confirm && source === "machine" && !unavailable && (
        <div className={styles.notice}>
          {exists ? (
            `Port ${confirm.port} is now forwarded.`
          ) : manage ? (
            <>
              Forward{" "}
              <strong>
                {name}:{confirm.port}
              </strong>{" "}
              {ports.ssh
                ? "over SSH to the same port on Smith’s computer? Other local apps can use it until closed or disconnected."
                : "privately through Radius? Only the signed-in owner can open it. It stays forwarded until closed."}
            </>
          ) : (
            "Only the owner with permission to manage forwards and use this machine can forward a new port."
          )}
          <div>
            <Button
              variant="outline"
              size="xs"
              disabled={action.pending}
              onClick={clear}
            >
              Cancel
            </Button>
            {(manage || exists) && (
              <Button
                size="xs"
                disabled={action.pending}
                onClick={() => void create()}
              >
                {action.pending
                  ? "Forwarding…"
                  : exists
                    ? "Open existing forward"
                    : ports.ssh
                      ? "Forward over SSH and open"
                      : "Forward privately and open"}
              </Button>
            )}
          </div>
        </div>
      )}
      {current && !active && !isLocal(current) && (
        <div className={styles.notice}>
          Many sites refuse to be shown here and stay blank.{" "}
          <a href={current} target="_blank" rel="noopener noreferrer">
            Open in a new tab
          </a>
        </div>
      )}
      {current ? (
        <Frame key={`${current}:${reload}`} url={current} viewport={viewport} />
      ) : (
        <div className={styles.empty}>
          {hint}
          {forwards.length > 0 && (
            <>
              <strong>{name} · Forwarded ports</strong>
              {forwards.map(({ label, url }) => (
                <Button
                  variant="outline"
                  size="xs"
                  key={url}
                  disabled={action.pending}
                  type="button"
                  onClick={() => open(url)}
                >
                  {label}
                </Button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  )
}
