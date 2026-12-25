import type { EpochMs } from "@earendil-works/pi-roam/v1"
import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web"
import { TimeAgo } from "@earendil-works/pi-roam/v1/web/sessions"
import { useCallback, useEffect, useMemo, useState } from "react"
import { Button } from "../../ui/button.tsx"
import { Checkbox } from "../../ui/checkbox.tsx"
import { footer, Frame } from "../../ui/frame.tsx"
import { LoaderCircleIcon } from "../../ui/icons.ts"
import {
  ErrorLine,
  RowHeading,
  RowList,
  RowNote,
  SearchField,
  ValueRow,
} from "../../ui/rows.tsx"
import { BrowserSettings } from "./contract.ts"

type Held = NonNullable<ReturnType<typeof useApi>>
type Status = Awaited<ReturnType<Held["plain"]["status"]>>
type Profile = Awaited<ReturnType<Held["plain"]["profiles"]>>[number]
type Site = Awaited<ReturnType<Held["plain"]["sites"]>>["sites"][number]

function useApi() {
  const hold = useHeld(BrowserSettings, {}, [])
  return hold.kind === "ready" ? hold.held : undefined
}
const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`

/** What agents may use of the owner's own browser. */
export function BrowserRows() {
  const api = useApi()
  const { overlap } = useAction(api)
  const change = useAction(api)
  const [status, setStatus] = useState<Status>()
  const [open, setOpen] = useState<"pair" | "cookies">()
  const load = useCallback(async () => {
    if (!api || document.hidden) return
    const result = await overlap((ctx) => api.plain.status({}, ctx))
    if (result.kind === "done") setStatus(result.value)
  }, [api, overlap])
  useEffect(() => {
    void load()
    const timer = setInterval(() => void load(), 3000)
    return () => clearInterval(timer)
  }, [load])
  if (!api || !status) return null
  const run = async (work: Parameters<typeof change.run>[0]) => {
    await change.run(work)
    await load()
  }
  const { extensions, shares, asking, cookies } = status
  const close = () => {
    setOpen(undefined)
    void load()
  }
  return (
    <div data-smith-own-browser="">
      <RowHeading>Your Chrome</RowHeading>
      <RowNote>
        Share one tab of your own Chrome with an agent that asks for it, with
        your sign-ins there. It never sees your other tabs.
      </RowNote>
      <RowList>
        {extensions.map(({ id, name, connected, seen }) => (
          <ValueRow
            key={id}
            label={name}
            description={
              connected ? (
                "Connected"
              ) : seen ? (
                <>
                  Last connected <TimeAgo at={seen as EpochMs} />
                </>
              ) : (
                "Not connected"
              )
            }
            control={
              <Button
                size="sm"
                variant="ghost"
                disabled={change.pending}
                onClick={() => void run((ctx) => api.plain.forget({ id }, ctx))}
              >
                Remove
              </Button>
            }
          />
        ))}
        {shares.map(({ id, title, agent }) => (
          <ValueRow
            key={id}
            label={title || "A tab"}
            description={
              agent ? `Used by ${agent}` : "Waits for an agent that asks"
            }
            control={
              <Button
                size="sm"
                variant="outline"
                disabled={change.pending}
                onClick={() => void run((ctx) => api.plain.stop({ id }, ctx))}
              >
                Stop
              </Button>
            }
          />
        ))}
        {asking.map(({ title, reason }, i) => (
          <ValueRow
            key={i}
            label={`${title} asks for a tab`}
            description={`${reason}. Choose it in Smith's popup, in Chrome's toolbar.`}
          />
        ))}
        <ValueRow
          label={
            extensions.length ? "Connect another Chrome" : "Connect Chrome"
          }
          description="With Smith's extension, on the device Smith runs on."
          control={
            <Button size="sm" variant="outline" onClick={() => setOpen("pair")}>
              Connect…
            </Button>
          }
        />
      </RowList>
      <RowHeading>Sign-ins for agents</RowHeading>
      <RowNote>
        Agents use a Chrome of their own that knows no accounts. You can give it
        the cookies of sites you choose. Every agent with a browser can then act
        as you there.
      </RowNote>
      <RowList>
        {cookies && (
          <ValueRow
            label={plural(cookies.sites.length, "site")}
            description={
              <>
                From {cookies.from}, <TimeAgo at={cookies.at as EpochMs} />.{" "}
                {cookies.sites.slice(0, 6).join(", ")}
                {cookies.sites.length > 6 &&
                  ` and ${cookies.sites.length - 6} more`}
              </>
            }
            control={
              <Button
                size="sm"
                variant="ghost"
                disabled={change.pending}
                onClick={() => void run((ctx) => api.plain.drop({}, ctx))}
              >
                Remove
              </Button>
            }
          />
        )}
        <ValueRow
          label={cookies ? "Choose again" : "Import cookies"}
          description={
            cookies
              ? "Replaces the ones above."
              : "From Chrome, Edge, Brave, Arc, Chromium or Firefox on this device."
          }
          control={
            <Button
              size="sm"
              variant="outline"
              onClick={() => setOpen("cookies")}
            >
              Choose sites…
            </Button>
          }
        />
      </RowList>
      <ErrorLine text={change.error} />
      {open === "pair" && <Pair api={api} known={extensions} onClose={close} />}
      {open === "cookies" && <Cookies api={api} onClose={close} />}
    </div>
  )
}

function Pair({
  api,
  known,
  onClose,
}: {
  api: Held
  known: Status["extensions"]
  onClose: () => void
}) {
  const { overlap } = useAction(api)
  const [code, setCode] = useState<Awaited<ReturnType<Held["plain"]["code"]>>>()
  const [error, setError] = useState<string>()
  const [before] = useState(() => new Set(known.map(({ id }) => id)))
  const joined = known.find(({ id }) => !before.has(id))
  useEffect(() => {
    void overlap((ctx) => api.plain.code({}, ctx)).then((result) => {
      if (result.kind === "done") setCode(result.value)
      if (result.kind === "failed") setError(result.error)
    })
  }, [api, overlap])
  return (
    <Frame title="Connect Chrome" onClose={onClose} busy={false}>
      {(close) => (
        <>
          <div className="flex flex-col gap-3 overflow-y-auto px-4 leading-5">
            {joined ? (
              <p role="status" className="m-0">
                {joined.name} is connected. When an agent asks for a tab, open
                that tab and choose the agent in Smith's popup.
              </p>
            ) : code ? (
              <ol className="m-0 flex list-decimal flex-col gap-3 ps-5">
                <li>
                  In Chrome, open <Copy text="chrome://extensions" /> and turn
                  on Developer mode.
                </li>
                <li>
                  {code.folder ? (
                    <>
                      Choose Load unpacked, and this folder:{" "}
                      <Copy text={code.folder} />
                    </>
                  ) : (
                    "Install Smith's extension."
                  )}
                </li>
                <li>
                  In the extension's options, enter <Copy text={code.address} />{" "}
                  and this code:
                  <strong
                    data-smith-code=""
                    className="mt-1 block font-mono text-lg tracking-widest select-all"
                  >
                    {code.code.slice(0, 4)}-{code.code.slice(4)}
                  </strong>
                </li>
              </ol>
            ) : (
              !error && <p className="m-0 text-muted-foreground">One moment…</p>
            )}
            {!joined && code && (
              <p className="m-0 text-xs text-muted-foreground">
                The code works once, for ten minutes. An extension belongs to
                one Smith: connecting it here disconnects it from another.
              </p>
            )}
            <ErrorLine {...(error ? { text: error } : {})} />
          </div>
          <footer className={footer}>
            <Button className="pointer-coarse:h-10" onClick={close}>
              Done
            </Button>
          </footer>
        </>
      )}
    </Frame>
  )
}
function Copy({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      title="Copy"
      className="cursor-pointer rounded border-0 bg-muted px-1.5 py-0.5 text-start font-mono text-xs [overflow-wrap:anywhere] text-foreground"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(
          () => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          },
          () => {}
        )
      }}
    >
      {copied ? "Copied" : text}
    </button>
  )
}

function Cookies({ api, onClose }: { api: Held; onClose: () => void }) {
  const action = useAction(api)
  const [profiles, setProfiles] = useState<Profile[]>()
  const [profile, setProfile] = useState<Profile>()
  const [sites, setSites] = useState<Site[]>()
  const [warning, setWarning] = useState<string>()
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [query, setQuery] = useState("")
  const { overlap } = action
  useEffect(() => {
    void overlap((ctx) => api.plain.profiles({}, ctx)).then((result) =>
      setProfiles(result.kind === "done" ? result.value : [])
    )
  }, [api, overlap])
  const shown = useMemo(
    () =>
      sites?.filter(({ domain }) =>
        domain.includes(query.trim().toLowerCase())
      ),
    [sites, query]
  )
  const busy = action.pending
  async function read(from: Profile) {
    setProfile(from)
    const result = await action.run((ctx) =>
      api.plain.sites({ profile: from.id }, ctx)
    )
    if (result.kind !== "done") return setProfile(undefined)
    setSites(result.value.sites)
    setWarning(result.value.warning)
  }
  return (
    <Frame
      title={sites ? "Which sites?" : "Import cookies"}
      onClose={onClose}
      busy={false}
      phone="full"
    >
      {(close) => (
        <>
          <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 leading-5">
            {!sites ? (
              <>
                <p className="m-0 text-muted-foreground">
                  {profile
                    ? "Reading. macOS may ask for your password on this Mac's screen, to unlock the cookies."
                    : profiles?.length === 0
                      ? "No browser with cookies was found on the device Smith runs on."
                      : "From which browser? Nothing is given to agents yet."}
                </p>
                <div className="flex flex-col gap-1 overflow-y-auto">
                  {profiles?.map((each) => (
                    <Button
                      key={each.id}
                      variant="outline"
                      className="h-10 shrink-0 justify-between"
                      disabled={busy}
                      onClick={() => void read(each)}
                    >
                      <span className="min-w-0 truncate">
                        {each.browserName}
                        <span className="ms-2 text-muted-foreground">
                          {each.name}
                        </span>
                      </span>
                      {profile?.id === each.id && (
                        <LoaderCircleIcon className="motion-safe:animate-spin" />
                      )}
                    </Button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <SearchField
                  placeholder="Find a site"
                  value={query}
                  onChange={setQuery}
                />
                <ul className="m-0 flex min-h-0 list-none flex-col overflow-y-auto overscroll-contain rounded-lg border border-border p-1">
                  {shown?.slice(0, 300).map(({ domain, tag }) => (
                    <li key={domain}>
                      <label className="flex min-h-8 cursor-pointer items-center gap-2.5 rounded-md px-1.5 hover:bg-muted/60 pointer-coarse:min-h-11">
                        <Checkbox
                          aria-label={domain}
                          checked={chosen.has(domain)}
                          onCheckedChange={(on) => {
                            const next = new Set(chosen)
                            if (on) next.add(domain)
                            else next.delete(domain)
                            setChosen(next)
                          }}
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {domain}
                        </span>
                        {tag && (
                          <span className="shrink-0 text-xs text-warning">
                            {tag}
                          </span>
                        )}
                      </label>
                    </li>
                  ))}
                  {!shown?.length && (
                    <li className="py-4 text-center text-muted-foreground">
                      No sites
                    </li>
                  )}
                </ul>
                <p className="m-0 text-xs text-muted-foreground">
                  {warning ? `${warning} ` : ""}Agents read what web pages say,
                  and a page can try to misuse a sign-in. Leave out email, money
                  and sign-in providers unless an agent needs them.
                </p>
              </>
            )}
            <ErrorLine text={action.error} />
          </div>
          {sites && (
            <footer className={footer}>
              <Button
                className="pointer-coarse:h-10"
                disabled={busy || !chosen.size || chosen.size > 500}
                onClick={async () => {
                  const result = await action.run((ctx) =>
                    api.plain.take(
                      { profile: profile!.id, sites: [...chosen] },
                      ctx
                    )
                  )
                  if (result.kind === "done") close()
                }}
              >
                {busy && (
                  <LoaderCircleIcon className="motion-safe:animate-spin" />
                )}
                {chosen.size
                  ? `Give agents ${plural(chosen.size, "site")}`
                  : "Choose sites"}
              </Button>
            </footer>
          )}
        </>
      )}
    </Frame>
  )
}
